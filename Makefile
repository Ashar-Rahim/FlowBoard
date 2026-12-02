COMPOSE := docker compose
RUN     := $(COMPOSE) run --rm --no-deps web
RUNDEPS := $(COMPOSE) run --rm web

.PHONY: help env build up down logs ps migrate makemigrations test lint format shell seed superuser

help:  ## List targets
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-16s %s\n", $$1, $$2}'

env:  ## Create .env from .env.example if missing
	@test -f .env || sed -e "s/^HOST_UID=.*/HOST_UID=$$(id -u)/" -e "s/^HOST_GID=.*/HOST_GID=$$(id -g)/" .env.example > .env

build: env  ## Build images
	$(COMPOSE) build

up: env  ## Start all services in the background
	$(COMPOSE) up -d --build

down:  ## Stop all services
	$(COMPOSE) down

logs:  ## Tail logs
	$(COMPOSE) logs -f --tail=100

ps:  ## Show service status
	$(COMPOSE) ps

migrate:  ## Apply database migrations
	$(RUNDEPS) python manage.py migrate

makemigrations:  ## Create new migrations
	$(RUNDEPS) python manage.py makemigrations

test:  ## Run the test suite (pass ARGS="-k health" to filter)
	$(RUNDEPS) pytest $(ARGS)

lint:  ## ruff + black --check
	$(RUN) sh -c "ruff check . && black --check ."

format:  ## Auto-fix lint and formatting
	$(RUN) sh -c "ruff check --fix . && black ."

shell:  ## Django shell
	$(RUNDEPS) python manage.py shell

seed:  ## Load demo data
	$(RUNDEPS) python manage.py seed $(ARGS)

superuser:  ## Create a superuser interactively
	$(RUNDEPS) python manage.py createsuperuser
