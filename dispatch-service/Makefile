.PHONY: run build test lint migrate-up migrate-down docker-up docker-down

# ── Variables ────────────────────────────────────────────────
APP_NAME := dispatch-service
CMD := ./cmd/server
DATABASE_URL ?= postgres://dispatch_user:dispatch_pass@localhost:5439/dispatch_db?sslmode=disable
MIGRATION_DIR := ./migrations

# ── Development ──────────────────────────────────────────────
run:
	go run $(CMD)/main.go

build:
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o bin/$(APP_NAME) $(CMD)/main.go

# ── Testing ──────────────────────────────────────────────────
test:
	go test -v -race -count=1 -timeout 120s ./...

test-short:
	go test -v -short -count=1 ./...

test-cover:
	go test -v -race -coverprofile=coverage.out ./...
	go tool cover -html=coverage.out -o coverage.html

# ── Lint ─────────────────────────────────────────────────────
lint:
	golangci-lint run ./...

# ── Migrations ───────────────────────────────────────────────
migrate-up:
	migrate -path $(MIGRATION_DIR) -database "$(DATABASE_URL)" up

migrate-down:
	migrate -path $(MIGRATION_DIR) -database "$(DATABASE_URL)" down 1

migrate-create:
	migrate create -ext sql -dir $(MIGRATION_DIR) -seq $(name)

# ── Docker ───────────────────────────────────────────────────
docker-up:
	docker compose -f deployments/docker-compose.yml up -d

docker-down:
	docker compose -f deployments/docker-compose.yml down

docker-build:
	docker build -f deployments/Dockerfile -t $(APP_NAME):latest .

# ── Helpers ──────────────────────────────────────────────────
tidy:
	go mod tidy

fmt:
	gofmt -s -w .
