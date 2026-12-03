PNPM ?= pnpm
COMPOSE ?= docker compose

.DEFAULT_GOAL := help
.PHONY: help install dev build test verify e2e docker-build docker-up docker-down docker-logs

help:
	@echo "install       pnpm install"
	@echo "dev           web on :3000, api on :4000"
	@echo "build         build every workspace"
	@echo "test          unit tests in every workspace"
	@echo "verify        format, typecheck, lint, test, build, bundle size (what CI runs)"
	@echo "e2e           Playwright + axe against a production build of web"
	@echo "docker-build  build container images"
	@echo "docker-up     start the compose stack"
	@echo "docker-down   stop the compose stack"
	@echo "docker-logs   tail logs"

install:
	$(PNPM) install

dev:
	$(PNPM) dev

build:
	$(PNPM) build

test:
	$(PNPM) test

verify:
	$(PNPM) verify

e2e:
	$(PNPM) --filter @scm/web build
	$(PNPM) e2e

docker-build:
	$(COMPOSE) build

docker-up:
	$(COMPOSE) up --build -d

docker-down:
	$(COMPOSE) down --remove-orphans

docker-logs:
	$(COMPOSE) logs -f
