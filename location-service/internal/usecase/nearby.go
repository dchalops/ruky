package usecase

import (
	"context"

	"github.com/google/uuid"
	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/repository"
	"github.com/ruky-app/location-service/pkg/metrics"
	"go.uber.org/zap"
)

const (
	categoryOverfetch = 5
	maxNearbySearch   = 500
)

type NearbyUseCase struct {
	log           *zap.Logger
	driverLocRepo repository.DriverLocationRepository
}

func NewNearbyUseCase(
	log *zap.Logger,
	driverLocRepo repository.DriverLocationRepository,
) *NearbyUseCase {
	return &NearbyUseCase{log: log, driverLocRepo: driverLocRepo}
}

type NearbyInput struct {
	Lat        float64
	Lng        float64
	RadiusKm   float64
	Limit      int
	CategoryID *uuid.UUID
}

func (uc *NearbyUseCase) Execute(ctx context.Context, input NearbyInput) ([]domain.NearbyDriver, error) {
	// Validate coordinates
	if input.Lat < -90 || input.Lat > 90 || input.Lng < -180 || input.Lng > 180 {
		return nil, domain.ErrInvalidCoordinates
	}

	if input.RadiusKm <= 0 {
		input.RadiusKm = 5.0
	}
	if input.Limit <= 0 {
		input.Limit = 20
	}

	timer := metrics.NewTimer(metrics.NearbySearchDuration)
	defer timer.ObserveDuration()

	// GEOSEARCH for nearby drivers. With a category filter, over-fetch so
	// drivers of other categories do not exhaust the limit before filtering.
	searchCount := input.Limit
	if input.CategoryID != nil {
		searchCount = input.Limit * categoryOverfetch
		if searchCount > maxNearbySearch {
			searchCount = maxNearbySearch
		}
	}
	geoResults, err := uc.driverLocRepo.GeoSearchNearby(ctx, input.Lng, input.Lat, input.RadiusKm, searchCount)
	if err != nil {
		uc.log.Error("GeoSearchNearby failed", zap.Error(err))
		return nil, domain.ErrInternal
	}

	drivers := make([]domain.NearbyDriver, 0, len(geoResults))
	for _, gr := range geoResults {
		status, err := uc.driverLocRepo.GetDriverStatus(ctx, gr.DriverID)
		if err != nil || status == nil {
			continue
		}

		// Filter by category if specified
		if input.CategoryID != nil && (status.CategoryID == nil || *status.CategoryID != *input.CategoryID) {
			continue
		}

		drivers = append(drivers, domain.NearbyDriver{
			DriverID:     gr.DriverID,
			Lat:          status.Lat,
			Lng:          status.Lng,
			Heading:      status.Heading,
			Speed:        status.Speed,
			CategoryID:   status.CategoryID,
			VehiclePlate: status.VehiclePlate,
			DistanceKm:   gr.Distance,
		})
		if len(drivers) >= input.Limit {
			break
		}
	}

	return drivers, nil
}
