# ─── Ruky Monorepo Makefile ───
COMPOSE := docker compose -p ruky
COMPOSE_MONITORING := docker compose -p ruky -f docker-compose.yml -f docker-compose.monitoring.yml
REGISTRY ?= ghcr.io/ruky-ec
TAG ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo "latest")

SERVICES := auth-service user-service catalog-service booking-service matching-service \
            pricing-service location-service dispatch-service notification-service \
            payment-service rating-service admin-bff admin-web

GO_SERVICES := booking-service matching-service pricing-service location-service dispatch-service
NEST_SERVICES := auth-service user-service catalog-service notification-service payment-service rating-service admin-bff

.PHONY: help up down restart logs migrate seed test lint build push clean monitoring monitoring-down health ps install

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-20s\033[0m %s\n", $$1, $$2}'

# ─── DOCKER COMPOSE ───
up: ## Start all services
	$(COMPOSE) up -d
	@echo "Waiting for services to be healthy..."
	@sleep 5
	@bash scripts/health-check.sh

down: ## Stop all services
	$(COMPOSE) down

restart: ## Restart all services (or one: make restart s=booking-service)
ifdef s
	$(COMPOSE) restart $(s)
else
	$(COMPOSE) restart
endif

logs: ## Show logs (make logs s=booking-service)
ifdef s
	$(COMPOSE) logs -f $(s)
else
	$(COMPOSE) logs -f
endif

ps: ## Show service status
	$(COMPOSE) ps

# ─── MONITORING ───
monitoring: ## Start monitoring stack (Prometheus + Grafana + Loki)
	$(COMPOSE_MONITORING) up -d prometheus grafana loki promtail

monitoring-down: ## Stop monitoring stack
	$(COMPOSE_MONITORING) down

# ─── DATABASE ───
migrate: ## Run all migrations
	@bash scripts/run-migrations.sh

seed: ## Seed all databases
	@bash scripts/seed-all.sh
	@bash scripts/seed-demo-units.sh
	@bash scripts/seed-demo-ads.sh

# ─── TESTING ───
test: ## Run tests for all services (or one: make test s=booking-service)
ifdef s
	@echo "Testing $(s)..."
	@cd $(s) && $(if $(filter $(s),$(GO_SERVICES)),go test ./... -v -count=1,npm test)
else
	@echo "Running all tests in parallel..."
	@$(foreach svc,$(GO_SERVICES),cd $(svc) && go test ./... -count=1 && cd .. && ) true
	@$(foreach svc,$(NEST_SERVICES),cd $(svc) && npm test && cd .. && ) true
	@cd admin-web && npm test && cd ..
endif

# ─── LINTING ───
lint: ## Lint all services
	@echo "Linting Go services..."
	@$(foreach svc,$(GO_SERVICES),cd $(svc) && golangci-lint run ./... && cd .. && ) true
	@echo "Linting NestJS services..."
	@$(foreach svc,$(NEST_SERVICES),cd $(svc) && npx eslint src/ --ext .ts && cd .. && ) true
	@echo "Linting admin-web..."
	@cd admin-web && npx eslint src/ --ext .ts,.tsx && npx tsc --noEmit && cd ..

# ─── BUILD ───
build: ## Build all Docker images for production
	@echo "Building auth-service..." && docker build -t ruky/auth-service:$(TAG) -t ruky/auth-service:latest -f auth-service/Dockerfile auth-service
	@echo "Building user-service..." && docker build -t ruky/user-service:$(TAG) -t ruky/user-service:latest -f user-service/Dockerfile user-service
	@echo "Building catalog-service..." && docker build -t ruky/catalog-service:$(TAG) -t ruky/catalog-service:latest -f catalog-service/Dockerfile catalog-service
	@echo "Building notification-service..." && docker build -t ruky/notification-service:$(TAG) -t ruky/notification-service:latest -f notification-service/Dockerfile notification-service
	@echo "Building booking-service..." && docker build -t ruky/booking-service:$(TAG) -t ruky/booking-service:latest -f booking-service/deployments/Dockerfile booking-service
	@echo "Building matching-service..." && docker build -t ruky/matching-service:$(TAG) -t ruky/matching-service:latest -f matching-service/deployments/Dockerfile matching-service
	@echo "Building pricing-service..." && docker build -t ruky/pricing-service:$(TAG) -t ruky/pricing-service:latest -f pricing-service/deployments/Dockerfile pricing-service
	@echo "Building location-service..." && docker build -t ruky/location-service:$(TAG) -t ruky/location-service:latest -f location-service/deployments/Dockerfile location-service
	@echo "Building dispatch-service..." && docker build -t ruky/dispatch-service:$(TAG) -t ruky/dispatch-service:latest -f dispatch-service/deployments/Dockerfile dispatch-service
	@echo "Building payment-service..." && docker build -t ruky/payment-service:$(TAG) -t ruky/payment-service:latest -f payment-service/deployments/Dockerfile payment-service
	@echo "Building rating-service..." && docker build -t ruky/rating-service:$(TAG) -t ruky/rating-service:latest -f rating-service/deployments/Dockerfile rating-service
	@echo "Building admin-bff..." && docker build -t ruky/admin-bff:$(TAG) -t ruky/admin-bff:latest -f admin-bff/deployments/Dockerfile admin-bff
	@echo "Building admin-web..." && docker build -t ruky/admin-web:$(TAG) -t ruky/admin-web:latest -f admin-web/Dockerfile admin-web

push: ## Push images to registry (tag & push to GHCR)
	@$(foreach svc,$(SERVICES),echo "Tagging & pushing $(svc)..." && docker tag ruky/$(svc):$(TAG) $(REGISTRY)/$(svc):$(TAG) && docker push $(REGISTRY)/$(svc):$(TAG) && ) true

# ─── UTILITIES ───
health: ## Check health of all services
	@bash scripts/health-check.sh

clean: ## Remove all containers, volumes, and images
	$(COMPOSE) down -v --rmi local
	docker system prune -f

install: ## Install all dependencies
	@$(foreach svc,$(NEST_SERVICES),echo "Installing $(svc)..." && cd $(svc) && npm ci && cd .. && ) true
	@cd admin-web && npm ci && cd ..
	@$(foreach svc,$(GO_SERVICES),echo "Installing $(svc)..." && cd $(svc) && go mod download && cd .. && ) true
