package client

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestGetAvailableVehicle_QueryAndDecode(t *testing.T) {
	route, sched := uuid.New(), uuid.New()
	ex1, ex2 := uuid.New(), uuid.New()
	var got url.Values
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/internal/vehicles/available" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		got = r.URL.Query()
		_, _ = w.Write([]byte(`{"vehicleId":"` + uuid.NewString() + `","driverId":"` + uuid.NewString() + `","capacity":4,"vehicleCapacity":5,"plate":"PBA-1"}`))
	}))
	defer srv.Close()

	v, err := NewCatalogClient(srv.URL).GetAvailableVehicle(context.Background(), VehicleQuery{
		RouteID: route, ScheduleID: sched, Date: time.Date(2026, 11, 18, 0, 0, 0, 0, time.UTC), Seats: 2,
		ExcludeDriverIDs: []uuid.UUID{ex1, ex2, ex1, uuid.Nil},
	})
	if err != nil {
		t.Fatal(err)
	}
	if v.Capacity != 4 || v.VehicleCapacity != 5 || v.Plate != "PBA-1" {
		t.Fatalf("unexpected vehicle %+v", v)
	}
	if got.Get("routeId") != route.String() || got.Get("scheduleId") != sched.String() ||
		got.Get("date") != "2026-11-18" || got.Get("seats") != "2" {
		t.Fatalf("unexpected query %v", got)
	}
	if got.Get("excludeDriverIds") != ex1.String()+","+ex2.String() || got.Has("excludeVehicleIds") {
		t.Fatalf("unexpected excludes %v", got)
	}
}

func TestGetAvailableVehicle_NotFoundIsNil(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()
	v, err := NewCatalogClient(srv.URL).GetAvailableVehicle(context.Background(), VehicleQuery{Date: time.Now()})
	if err != nil || v != nil {
		t.Fatalf("want (nil,nil) got (%v,%v)", v, err)
	}
}

func TestGetAvailableVehicle_ServerErrorIsError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()
	if _, err := NewCatalogClient(srv.URL).GetAvailableVehicle(context.Background(), VehicleQuery{Date: time.Now()}); err == nil {
		t.Fatal("expected error")
	}
}

func TestScheduleParseDepartureTime(t *testing.T) {
	for in, want := range map[string][3]int{"07:30": {7, 30, 0}, "18:05:09": {18, 5, 9}} {
		h, m, s, err := (&ScheduleResponse{DepartureTime: in}).ParseDepartureTime()
		if err != nil || [3]int{h, m, s} != want {
			t.Errorf("%s -> %d:%d:%d %v", in, h, m, s, err)
		}
	}
	if _, _, _, err := (&ScheduleResponse{DepartureTime: "7h"}).ParseDepartureTime(); err == nil {
		t.Error("expected error")
	}
}
