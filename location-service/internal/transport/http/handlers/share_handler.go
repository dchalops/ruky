package handlers

import (
	"crypto/rand"
	_ "embed"
	"encoding/base64"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/gofiber/fiber/v2"
	"github.com/google/uuid"
	"github.com/ruky-app/location-service/internal/client"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/repository"
	reporedis "github.com/ruky-app/location-service/internal/repository/redis"
	"github.com/ruky-app/location-service/internal/transport/http/middleware"
	"go.uber.org/zap"
)

//go:embed share_page.html
var sharePage []byte

// shareTTL: a link outlives any trip; an ended trip shows "terminado".
const shareTTL = 24 * time.Hour

// statusCacheTTL limits calls to booking / dispatch from public viewers.
const statusCacheTTL = 10 * time.Second

// ShareHandler: "Compartir viaje". The passenger creates a public link
// (ownership proven with their token against booking / dispatch); anyone
// with the link sees the driver's live position until the trip ends.
type ShareHandler struct {
	log     *zap.Logger
	shares  *reporedis.TripShareRepo
	drivers repository.DriverLocationRepository
	source  *client.TripSourceClient

	mu    sync.Mutex
	cache map[string]cachedSnapshot
}

type cachedSnapshot struct {
	snap *client.TripSnapshot
	at   time.Time
}

func NewShareHandler(
	log *zap.Logger,
	shares *reporedis.TripShareRepo,
	drivers repository.DriverLocationRepository,
	source *client.TripSourceClient,
) *ShareHandler {
	return &ShareHandler{log: log, shares: shares, drivers: drivers, source: source, cache: map[string]cachedSnapshot{}}
}

type createShareRequest struct {
	Kind        string             `json:"kind"`
	ID          string             `json:"id"`
	SharedBy    string             `json:"sharedBy"`
	Title       string             `json:"title"`
	DriverName  string             `json:"driverName"`
	Vehicle     string             `json:"vehicle"`
	Plate       string             `json:"plate"`
	Origin      *domain.SharePoint `json:"origin"`
	Destination *domain.SharePoint `json:"destination"`
}

// Create — POST /api/v1/locations/shares (passenger JWT).
// → 201 {token, path, expiresAt}
func (h *ShareHandler) Create(c *fiber.Ctx) error {
	var req createShareRequest
	if err := c.BodyParser(&req); err != nil {
		return problem(c, 400, "INVALID_BODY", "Datos inválidos", "El cuerpo de la solicitud no es válido")
	}
	kind := strings.ToUpper(strings.TrimSpace(req.Kind))
	refID, err := uuid.Parse(req.ID)
	if err != nil || (kind != client.TripKindBooking && kind != client.TripKindRide) {
		return problem(c, 400, "INVALID_TRIP", "Viaje inválido", "kind debe ser BOOKING o RIDE e id un UUID")
	}
	if !validPoint(req.Origin) || !validPoint(req.Destination) {
		return problem(c, 400, "INVALID_POINT", "Punto inválido", "Coordenadas de origen o destino inválidas")
	}

	// Ownership: read the trip with the passenger's own token.
	snap, err := h.source.Fetch(c.Context(), kind, refID, c.Get("Authorization"))
	if errors.Is(err, client.ErrTripNotFound) {
		return problem(c, 404, "TRIP_NOT_FOUND", "Viaje no encontrado", "No encontramos ese viaje en tu cuenta")
	}
	if err != nil {
		return problem(c, 502, "TRIP_SOURCE_UNAVAILABLE", "Servicio no disponible", "No pudimos verificar el viaje. Intenta de nuevo.")
	}
	userID := middleware.GetUserID(c)
	if snap.PassengerID != userID {
		return problem(c, 403, "NOT_YOUR_TRIP", "Viaje ajeno", "Solo puedes compartir tus propios viajes")
	}
	if snap.Ended {
		return problem(c, 409, "TRIP_ENDED", "Viaje terminado", "Este viaje ya terminó o fue cancelado")
	}

	token, err := newShareToken()
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	share := &domain.TripShare{
		Token:       token,
		Kind:        kind,
		RefID:       refID,
		PassengerID: userID,
		SharedBy:    clip(req.SharedBy, 60),
		Title:       clip(req.Title, 120),
		DriverName:  clip(req.DriverName, 80),
		Vehicle:     clip(req.Vehicle, 80),
		Plate:       clip(req.Plate, 20),
		Origin:      cleanPoint(req.Origin),
		Destination: cleanPoint(req.Destination),
		CreatedAt:   now,
		ExpiresAt:   now.Add(shareTTL),
	}
	if err := h.shares.Save(c.Context(), share); err != nil {
		return err
	}
	return c.Status(201).JSON(fiber.Map{
		"token":     token,
		"path":      "/api/v1/locations/shares/" + token + "/view",
		"expiresAt": share.ExpiresAt,
	})
}

// Stop — DELETE /api/v1/locations/shares/:token (owner).
func (h *ShareHandler) Stop(c *fiber.Ctx) error {
	share, err := h.shares.Get(c.Context(), c.Params("token"))
	if err != nil {
		return err
	}
	if share == nil {
		return c.SendStatus(204)
	}
	if share.PassengerID != middleware.GetUserID(c) {
		return problem(c, 403, "NOT_YOUR_SHARE", "Enlace ajeno", "Solo quien compartió el viaje puede detenerlo")
	}
	if err := h.shares.Delete(c.Context(), share.Token); err != nil {
		return err
	}
	return c.SendStatus(204)
}

// PublicGet — GET /api/v1/locations/shares/:token (no auth): live data.
func (h *ShareHandler) PublicGet(c *fiber.Ctx) error {
	c.Set("Cache-Control", "no-store")
	share, err := h.shares.Get(c.Context(), c.Params("token"))
	if err != nil {
		return err
	}
	if share == nil {
		return problem(c, 404, "SHARE_NOT_FOUND", "Enlace no disponible", "Este enlace venció o el pasajero dejó de compartir el viaje")
	}

	snap := h.snapshot(c, share)
	resp := fiber.Map{
		"kind":        share.Kind,
		"sharedBy":    share.SharedBy,
		"title":       share.Title,
		"driverName":  share.DriverName,
		"vehicle":     share.Vehicle,
		"plate":       share.Plate,
		"origin":      share.Origin,
		"destination": share.Destination,
		"expiresAt":   share.ExpiresAt,
		"status":      "",
		"statusLabel": "Viaje en curso",
		"ended":       false,
		"driver":      nil,
	}
	if snap != nil {
		resp["status"] = snap.Status
		resp["statusLabel"] = statusLabel(share.Kind, snap.Status)
		resp["ended"] = snap.Ended
		// The driver's position only while the trip is active.
		if !snap.Ended && snap.DriverID != nil {
			st, _ := h.drivers.GetDriverStatus(c.Context(), *snap.DriverID)
			if st == nil {
				st, _ = h.drivers.GetLastSeen(c.Context(), *snap.DriverID)
			}
			if st != nil {
				resp["driver"] = fiber.Map{
					"lat": st.Lat, "lng": st.Lng, "heading": st.Heading, "updatedAt": st.LastPingAt,
				}
			}
		}
	}
	return c.JSON(resp)
}

// TripDriver — GET /api/v1/locations/trips/:kind/:id/driver (passenger JWT):
// the current position of the driver of the passenger's own booking (kind
// "booking") or private ride ("ride"). The app polls it besides the trip
// WebSocket, so the car shows up at once and on networks that cut WS.
// → {status, ended, driver: {lat, lng, heading, updatedAt} | null}
func (h *ShareHandler) TripDriver(c *fiber.Ctx) error {
	c.Set("Cache-Control", "no-store")
	kind := strings.ToUpper(c.Params("kind"))
	if kind != client.TripKindBooking && kind != client.TripKindRide {
		return problem(c, 400, "INVALID_TRIP", "Viaje inválido", "kind debe ser booking o ride")
	}
	refID, err := uuid.Parse(c.Params("id"))
	if err != nil {
		return problem(c, 400, "INVALID_TRIP", "Viaje inválido", "id debe ser un UUID")
	}
	userID := middleware.GetUserID(c)
	key := "me:" + userID.String() + ":" + kind + ":" + refID.String()

	h.mu.Lock()
	cached, ok := h.cache[key]
	h.mu.Unlock()
	snap := cached.snap
	if !ok || time.Since(cached.at) >= 5*time.Second {
		// Ownership: read the trip with the passenger's own token.
		snap, err = h.source.Fetch(c.Context(), kind, refID, c.Get("Authorization"))
		if errors.Is(err, client.ErrTripNotFound) {
			return problem(c, 404, "TRIP_NOT_FOUND", "Viaje no encontrado", "No encontramos ese viaje en tu cuenta")
		}
		if err != nil {
			return problem(c, 502, "TRIP_SOURCE_UNAVAILABLE", "Servicio no disponible", "No pudimos leer el viaje. Intenta de nuevo.")
		}
		h.mu.Lock()
		if len(h.cache) > 5000 {
			h.cache = map[string]cachedSnapshot{}
		}
		h.cache[key] = cachedSnapshot{snap: snap, at: time.Now()}
		h.mu.Unlock()
	}
	if snap.PassengerID != userID {
		return problem(c, 404, "TRIP_NOT_FOUND", "Viaje no encontrado", "No encontramos ese viaje en tu cuenta")
	}
	resp := fiber.Map{"status": snap.Status, "ended": snap.Ended, "driver": nil}
	if !snap.Ended && snap.DriverID != nil {
		st, _ := h.drivers.GetDriverStatus(c.Context(), *snap.DriverID)
		if st == nil {
			st, _ = h.drivers.GetLastSeen(c.Context(), *snap.DriverID)
		}
		if st != nil {
			resp["driver"] = fiber.Map{
				"lat": st.Lat, "lng": st.Lng, "heading": st.Heading, "updatedAt": st.LastPingAt,
			}
		}
	}
	return c.JSON(resp)
}

// PublicView — GET /api/v1/locations/shares/:token/view: the web page.
func (h *ShareHandler) PublicView(c *fiber.Ctx) error {
	c.Set("Content-Type", "text/html; charset=utf-8")
	c.Set("Cache-Control", "no-store")
	c.Set("X-Content-Type-Options", "nosniff")
	// Only the origin (never the path, which holds the token). OpenStreetMap's
	// tile servers block requests without a Referer ("Access blocked" tiles):
	// with no-referrer the shared page showed an empty map.
	c.Set("Referrer-Policy", "strict-origin")
	return c.Send(sharePage)
}

// snapshot refreshes status/driver through a SERVICE token (cached 10 s).
func (h *ShareHandler) snapshot(c *fiber.Ctx, share *domain.TripShare) *client.TripSnapshot {
	h.mu.Lock()
	if cached, ok := h.cache[share.Token]; ok && time.Since(cached.at) < statusCacheTTL {
		h.mu.Unlock()
		return cached.snap
	}
	h.mu.Unlock()

	snap, err := h.source.Fetch(c.Context(), share.Kind, share.RefID, "")
	if err != nil {
		h.log.Warn("trip share: status refresh failed",
			zap.String("kind", share.Kind), zap.String("refId", share.RefID.String()), zap.Error(err))
		return nil
	}
	h.mu.Lock()
	if len(h.cache) > 5000 { // simple bound; entries refresh every 10 s anyway
		h.cache = map[string]cachedSnapshot{}
	}
	h.cache[share.Token] = cachedSnapshot{snap: snap, at: time.Now()}
	h.mu.Unlock()
	return snap
}

func statusLabel(kind, status string) string {
	labels := map[string]string{
		// shared-route booking
		"PENDING_PAYMENT":  "Procesando la reserva",
		"PAID":             "Reservado · esperando la salida",
		"ASSIGNED":         "Unidad asignada · esperando la salida",
		"DRIVER_ON_WAY":    "El conductor va en camino",
		"DRIVER_ARRIVED":   "El conductor llegó al punto de subida",
		"ON_BOARD":         "En viaje",
		"COMPLETED":        "Viaje terminado",
		"CANCELLED_CLIENT": "Viaje cancelado",
		"CANCELLED_SYSTEM": "Viaje cancelado",
		"NO_SHOW":          "Viaje no realizado",
		// private ride
		"SEARCHING": "Buscando conductor",
		"SCHEDULED": "Carrera programada",
		"ON_TRIP":   "En viaje",
		"CANCELLED": "Viaje cancelado",
	}
	if kind == client.TripKindRide && status == "ASSIGNED" {
		return "El conductor va en camino"
	}
	if l, ok := labels[status]; ok {
		return l
	}
	return "Viaje en curso"
}

func newShareToken() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func validPoint(p *domain.SharePoint) bool {
	return p == nil || (p.Lat >= -90 && p.Lat <= 90 && p.Lng >= -180 && p.Lng <= 180)
}

func cleanPoint(p *domain.SharePoint) *domain.SharePoint {
	if p == nil || (p.Lat == 0 && p.Lng == 0) {
		return nil
	}
	return &domain.SharePoint{Label: clip(p.Label, 200), Lat: p.Lat, Lng: p.Lng}
}

func clip(s string, max int) string {
	s = strings.TrimSpace(s)
	r := []rune(s)
	if len(r) > max {
		return string(r[:max])
	}
	return s
}

func problem(c *fiber.Ctx, status int, typ, title, detail string) error {
	return c.Status(status).JSON(fiber.Map{"type": typ, "title": title, "status": status, "detail": detail})
}
