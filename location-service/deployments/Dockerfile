# ── Stage 1: Build ────────────────────────────────────────────────────
FROM golang:1.22-alpine AS builder
RUN apk add --no-cache git ca-certificates
WORKDIR /app

COPY go.mod ./
RUN go mod download 2>/dev/null || true

COPY . .
RUN go mod tidy
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
    go build -ldflags="-s -w" -o /location-service ./cmd/server/main.go

# ── Stage 2: Production (<30MB distroless) ────────────────────────────
FROM gcr.io/distroless/static-debian12:nonroot

COPY --from=builder /location-service /location-service
COPY --from=builder /app/migrations /migrations

USER nonroot:nonroot

EXPOSE 3007

ENTRYPOINT ["/location-service"]
