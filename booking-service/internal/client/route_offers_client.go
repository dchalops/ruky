package client

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"time"

	"github.com/google/uuid"
	"github.com/ruky-app/booking-service/internal/domain"
)

// ── catalog-service: routes and schedules operating on a date ───────

// RouteSummary is an active route of the public catalog list.
type RouteSummary struct {
	ID              uuid.UUID `json:"id"`
	Name            string    `json:"name"`
	ShortName       *string   `json:"shortName"`
	OriginName      string    `json:"originName"`
	DestinationName string    `json:"destinationName"`
	MinPassengers   *int      `json:"minPassengers"`
	Status          string    `json:"status"`
}

// ScheduleOnDate is a schedule operating on a date (catalog availability).
type ScheduleOnDate struct {
	ScheduleID    uuid.UUID `json:"scheduleId"`
	DepartureTime string    `json:"departureTime"`
	ArrivalTime   string    `json:"arrivalTime"`
}

// ListActiveRoutes → GET /api/v1/routes?perPage=100 (cached).
func (c *CatalogClient) ListActiveRoutes(ctx context.Context) ([]RouteSummary, error) {
	const key = "routes:active"
	if v, ok := c.cached(key); ok {
		return v.([]RouteSummary), nil
	}
	var raw json.RawMessage
	if err := c.getJSON(ctx, "/api/v1/routes?perPage=100", &raw); err != nil {
		return nil, err
	}
	all, err := decodeList[RouteSummary](raw)
	if err != nil {
		return nil, fmt.Errorf("decode routes: %w", err)
	}
	routes := make([]RouteSummary, 0, len(all))
	for _, r := range all {
		if r.Status == "" || r.Status == "ACTIVE" {
			routes = append(routes, r)
		}
	}
	c.store(key, routes)
	return routes, nil
}

// GetAvailability → GET /api/v1/routes/:id/availability?date= (cached).
func (c *CatalogClient) GetAvailability(ctx context.Context, routeID uuid.UUID, date time.Time) ([]ScheduleOnDate, error) {
	d := date.Format("2006-01-02")
	key := "availability:" + routeID.String() + ":" + d
	if v, ok := c.cached(key); ok {
		return v.([]ScheduleOnDate), nil
	}
	var raw json.RawMessage
	if err := c.getJSON(ctx, "/api/v1/routes/"+routeID.String()+"/availability?date="+url.QueryEscape(d), &raw); err != nil {
		return nil, err
	}
	list, err := decodeList[ScheduleOnDate](raw)
	if err != nil {
		return nil, fmt.Errorf("decode availability: %w", err)
	}
	c.store(key, list)
	return list, nil
}

// ── unit lookups for driver applications ────────────────────────────

// DriverVehicle is the active vehicle of a driver (catalog /vehicles/by-driver).
type DriverVehicle struct {
	domain.UnitVehicle
	Status string `json:"status"`
}

// GetVehicleByDriver → catalog GET /api/v1/vehicles/by-driver/:id (SERVICE token).
// nil when the driver has no vehicle.
func (c *UnitClient) GetVehicleByDriver(ctx context.Context, driverID uuid.UUID) (*DriverVehicle, error) {
	var raw struct {
		ID       string  `json:"id"`
		Plate    string  `json:"plate"`
		Brand    string  `json:"brand"`
		Model    string  `json:"model"`
		Year     int     `json:"year"`
		Color    string  `json:"color"`
		Capacity int     `json:"capacity"`
		PhotoURL *string `json:"photoUrl"`
		Status   string  `json:"status"`
	}
	found, err := c.getJSONOptional(ctx, c.catalogURL+"/api/v1/vehicles/by-driver/"+driverID.String(), &raw)
	if err != nil || !found {
		return nil, err
	}
	return &DriverVehicle{
		UnitVehicle: domain.UnitVehicle{
			ID: raw.ID, Plate: raw.Plate, Brand: raw.Brand, Model: raw.Model,
			Year: raw.Year, Color: raw.Color, Capacity: raw.Capacity, PhotoURL: raw.PhotoURL,
		},
		Status: raw.Status,
	}, nil
}

// DriverEligibility is the account and KYC state of a driver.
type DriverEligibility struct {
	AccountStatus string
	KycStatus     string
	// Driver app access (monthly subscription + administrative block, user-service).
	AccessEnabled bool
	AccessMessage string
}

// Eligible: active account with approved documents (KYC).
func (e DriverEligibility) Eligible() bool {
	return (e.AccountStatus == "" || e.AccountStatus == "ACTIVE") && e.KycStatus == "APPROVED"
}

// GetDriverEligibility → user-service GET /api/v1/users/drivers/:id (SERVICE token).
func (c *UnitClient) GetDriverEligibility(ctx context.Context, driverID uuid.UUID) (*DriverEligibility, error) {
	var raw struct {
		AccountStatus string `json:"accountStatus"`
		KycStatus     string `json:"kycStatus"`
		Access        *struct {
			Enabled bool    `json:"enabled"`
			Message *string `json:"message"`
		} `json:"access"`
	}
	found, err := c.getJSONOptional(ctx, c.userURL+"/api/v1/users/drivers/"+driverID.String(), &raw)
	if err != nil || !found {
		return nil, err
	}
	e := &DriverEligibility{AccountStatus: raw.AccountStatus, KycStatus: raw.KycStatus, AccessEnabled: true}
	if raw.Access != nil {
		e.AccessEnabled = raw.Access.Enabled
		if raw.Access.Message != nil {
			e.AccessMessage = *raw.Access.Message
		}
	}
	return e, nil
}

// ListEligibleDriverIDs → user-service GET /api/v1/users/drivers (SERVICE
// token): active drivers with approved KYC and a vehicle — the audience of
// "a unit is needed" pushes.
func (c *UnitClient) ListEligibleDriverIDs(ctx context.Context) ([]string, error) {
	ids := []string{}
	for page := 1; page <= 10; page++ {
		var body struct {
			Data []struct {
				ID            string  `json:"id"`
				KycStatus     string  `json:"kycStatus"`
				AccountStatus string  `json:"accountStatus"`
				VehicleID     *string `json:"vehicleId"`
			} `json:"data"`
			TotalPages int `json:"totalPages"`
		}
		u := fmt.Sprintf("%s/api/v1/users/drivers?status=ACTIVE&kycStatus=APPROVED&limit=100&page=%d", c.userURL, page)
		if err := c.getJSON(ctx, u, true, &body); err != nil {
			return nil, err
		}
		for _, d := range body.Data {
			if d.VehicleID != nil && *d.VehicleID != "" && (d.AccountStatus == "" || d.AccountStatus == "ACTIVE") {
				ids = append(ids, d.ID)
			}
		}
		if page >= body.TotalPages {
			break
		}
	}
	return ids, nil
}

// PicoPlacaCheck is catalog's answer for a driver's vehicle in an interval.
type PicoPlacaCheck struct {
	Restricted bool    `json:"restricted"`
	Message    *string `json:"message"`
}

// CheckPicoPlaca → catalog GET /api/v1/internal/pico-placa/check (internal
// network): is the driver's vehicle restricted (pico y placa) in [from, to]?
func (c *UnitClient) CheckPicoPlaca(ctx context.Context, driverID uuid.UUID, from, to time.Time) (*PicoPlacaCheck, error) {
	q := url.Values{}
	q.Set("driverId", driverID.String())
	q.Set("from", from.UTC().Format(time.RFC3339))
	q.Set("to", to.UTC().Format(time.RFC3339))
	var out PicoPlacaCheck
	found, err := c.getJSONOptional(ctx, c.catalogURL+"/api/v1/internal/pico-placa/check?"+q.Encode(), &out)
	if err != nil || !found {
		return nil, err
	}
	return &out, nil
}
