package worker

import (
	"context"
	"time"

	"github.com/ruky-app/location-service/internal/domain"
	"github.com/ruky-app/location-service/internal/repository"
	"github.com/ruky-app/location-service/pkg/metrics"
	"go.uber.org/zap"
)

type TimescaleWriter struct {
	log           *zap.Logger
	pingRepo      repository.LocationPingRepository
	pingChan      <-chan *domain.LocationPing
	flushInterval time.Duration
	flushSize     int
}

func NewTimescaleWriter(
	log *zap.Logger,
	pingRepo repository.LocationPingRepository,
	pingChan <-chan *domain.LocationPing,
	flushInterval time.Duration,
	flushSize int,
) *TimescaleWriter {
	return &TimescaleWriter{
		log:           log,
		pingRepo:      pingRepo,
		pingChan:      pingChan,
		flushInterval: flushInterval,
		flushSize:     flushSize,
	}
}

// Run starts the batch writer loop. Blocks until ctx is cancelled.
func (w *TimescaleWriter) Run(ctx context.Context) {
	w.log.Info("timescale writer started",
		zap.Duration("flushInterval", w.flushInterval),
		zap.Int("flushSize", w.flushSize),
	)

	buffer := make([]*domain.LocationPing, 0, w.flushSize)
	ticker := time.NewTicker(w.flushInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			// Flush remaining pings
			if len(buffer) > 0 {
				w.flush(ctx, buffer)
			}
			w.log.Info("timescale writer stopping")
			return

		case ping, ok := <-w.pingChan:
			if !ok {
				if len(buffer) > 0 {
					w.flush(ctx, buffer)
				}
				return
			}
			buffer = append(buffer, ping)
			if len(buffer) >= w.flushSize {
				w.flush(ctx, buffer)
				buffer = make([]*domain.LocationPing, 0, w.flushSize)
			}

		case <-ticker.C:
			if len(buffer) > 0 {
				w.flush(ctx, buffer)
				buffer = make([]*domain.LocationPing, 0, w.flushSize)
			}
		}
	}
}

func (w *TimescaleWriter) flush(ctx context.Context, pings []*domain.LocationPing) {
	start := time.Now()

	if err := w.pingRepo.InsertBatch(ctx, pings); err != nil {
		w.log.Error("batch insert failed",
			zap.Int("batchSize", len(pings)),
			zap.Error(err),
		)
		// Retry with backoff
		for attempt := 1; attempt <= 3; attempt++ {
			time.Sleep(time.Duration(attempt*100) * time.Millisecond)
			if err := w.pingRepo.InsertBatch(ctx, pings); err == nil {
				break
			}
			if attempt == 3 {
				w.log.Error("batch insert failed after retries, dropping pings",
					zap.Int("droppedCount", len(pings)),
				)
				metrics.PingDropped.Add(float64(len(pings)))
			}
		}
		return
	}

	duration := time.Since(start).Seconds()
	metrics.BatchInsertDuration.Observe(duration)
	metrics.BatchInsertSize.Observe(float64(len(pings)))
}
