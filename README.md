# OLKD Svelte

A SvelteKit-based map application with OpenLayers, migrated from the AngularJS-based bielefeldGEOCLIENT.

## Requirements

### Debian/Ubuntu

```sh
# Docker
sudo apt update
sudo apt install docker.io docker-compose-v2
sudo systemctl enable --now docker
sudo usermod -aG docker $USER
# Log out and back in for group changes to take effect

# Without Docker (native development)
sudo apt install nodejs npm python3 python3-venv
```

### Arch Linux / Manjaro

```sh
# Docker
sudo pacman -S docker docker-compose
sudo systemctl enable --now docker
sudo usermod -aG docker $USER
# Log out and back in for group changes to take effect

# Without Docker (native development)
sudo pacman -S nodejs npm python python-virtualenv
```

## Project Structure

```
OLKD_Svelte/
├── src/                          # SvelteKit frontend
│   ├── lib/
│   │   ├── components/           # Svelte components (Map, Layerswitcher)
│   │   ├── layers/               # Layer classes (TiledWMS, WMTS, etc.)
│   │   ├── services/             # API client
│   │   └── stores/               # Svelte stores (config, map, layers)
│   └── routes/                   # SvelteKit routes (see layout hierarchy below)
├── backend/                      # Standalone Flask API
│   ├── munimap/                  # Flask application
│   │   └── alembic/              # User database migrations
│   ├── data/                     # Local SQLite user database for start-dev.sh (git-ignored;
│   │                             #   Docker uses the volume user-db instead)
│   ├── configs/                  # YAML configuration files
│   │   ├── app_configs/          # Application configurations
│   │   ├── layers_conf/          # Layer definitions
│   │   ├── tours/                # Help tours (default.yaml, ...)
│   │   └── static_geojson/       # Static GeoJSON files
│   └── Dockerfile
├── print/                        # MapFish Print config and page templates
├── Dockerfile                    # Frontend Dockerfile (multi-stage)
├── docker-compose.yml            # Development setup
├── docker-compose.prod.yml       # Production setup
├── nginx.conf                    # Production nginx config
├── start-dev.sh                  # Native development startup script
└── package.json
```

## Route Layout Hierarchy

```
app/+layout.svelte               ← Map shell, Sidebar, navigation controls (all /app/* routes)
  app/[[config]]/+layout.svelte  ← SearchBox, Print, Draw, MetadataPopup (generic apps)
    app/[[config]]/+page.svelte  ← URL: /app/ or /app/<name>/
  app/transport/+page.svelte     ← DayNightSwitch, SearchConnection; URL: /app/transport/
```

`app/transport/` is a static route and takes precedence over `[[config]]`, so it does not inherit the generic layout extras.

## Quick Start (Docker)

### Development

```sh
docker compose up
```

This starts:
- Flask API on http://localhost:8080
- SvelteKit dev server on http://localhost:5173
- MapFish Print server for the backend (restart `munimap-print` after changing `print/`)

Open http://localhost:5173/app/default/ for the generic map app, or http://localhost:5173/app/transport/ for the ÖPNV transport app.

Source code is mounted as volumes, so changes will hot-reload automatically.

### ALKIS test database (optional)

A plain `docker compose up` does not start the ALKIS database; add the profile `alkis`:

```sh
docker compose --profile alkis up
```

This also starts PostGIS on `127.0.0.1:5433` (database, user and password `alkis`). To start
only the database, e.g. for `./start-dev.sh`: `docker compose up -d alkis-db`.

Fill it once while it is running:

```sh
alkis-dev/import.sh
```

The import takes about 25 minutes and needs GDAL ≥ 3.8 with the NAS driver, psql, GNU parallel,
git, make, curl and unzip on the host. It loads open data for Bielefeld plus made-up owners.
Rerunning it rebuilds the database from scratch.

### Production

```sh
docker compose -f docker-compose.prod.yml up -d
```

This builds optimized images and serves the app on http://localhost:80 with nginx.

### Useful Docker Commands

```sh
# Rebuild after Dockerfile changes
docker compose build --no-cache

# View logs
docker compose logs -f

# Stop containers
docker compose down

# Remove all containers and volumes (includes the local user database, see below)
docker compose down -v
```

## Quick Start (Native)

### Development (both frontend and backend)

```sh
./start-dev.sh
```

Printing also needs `docker compose up -d munimap-print`.

### Frontend Only (with external backend)

```sh
npm install
npm run dev
```

### Backend Only

```sh
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head   # create/update the local SQLite user database
FLASK_APP=munimap.app:create_app flask run --host=0.0.0.0 --port=8080
```

## API Endpoints

- `GET /api/v1/app/<config>/config` - Application and layer configuration
- `GET /api/v1/app/config` - Default configuration
- `GET /api/v1/app/<config>/catalog` - Catalog groups
- `GET /proxy/wms/<hash>/service` - WMS proxy (`GetMap`, `GetFeatureInfo`, `GetLegendGraphic`);
  layers by their configured name
- `GET /proxy/sensorthings/<hash>/<layer_name>/...` - SensorThings proxy
- `GET /static_geojson/<filename>` - Static GeoJSON files
- `POST /export/map`, `GET /export/map/<id>/status`, `/export/map/<id>/download` - Print jobs
- `GET /health` - Health check
- `/api/v1/auth/...` - Login, logout, current user, password change and recovery
- `/api/v1/settings/...` - Saved map profiles of the logged-in user (profiles saved by the
  AngularJS app are converted when loaded)
- `/admin/...` - Admin interface and its API (members of the admin group): app/layer
  configs, users, groups, protected layers and projects
- Writes to `/admin/api`, `/api/v1/auth` and `/api/v1/settings` need the session's CSRF token in the
  `X-CSRF-Token` header (from `GET /api/v1/auth/me`, or `<meta name="csrf-token">` on
  the server-rendered pages)
- `GET /projects` - Project list of the logged-in user
- `GET /login`, `/no-access`, `/password/forgot`, `/password/recover/<token>`,
  `/password/change` - Server-rendered login and password pages

## Development Workflow

Thank you for considering contributing to this project! We appreciate your help in making it better.

1. Create a new branch for your feature or bug fix: `git checkout -b feature/your-feature-name`.
2. Make your changes and ensure they adhere to the project's coding style.
3. Commit your changes using [Semantic Commit Messages](https://semantic-release.gitbook.io/semantic-release/#commit-message-format) to ensure clear and consistent commit history.
4. Push your branch to your forked repository: `git push origin feature/your-feature-name`.
5. Submit a pull request to the main repository's `main` branch, including a clear description of your changes.

## Building for Production

### With Docker

```sh
docker compose -f docker-compose.prod.yml build
```

### Without Docker

```sh
npm run build
```

The build output will be in the `build/` directory.

## Configuration

### Application Configuration

Edit `backend/configs/app_configs/default.yaml` to customize:
- Map center, zoom, projection
- Enabled components (layerswitcher, print, etc.)
- Background and overlay layer selection
- Default visible layers

### Layer Configuration

Add/modify YAML files in `backend/configs/layers_conf/` to define:
- WMS/WMTS/GeoJSON layers
- Layer groups
- Layer metadata and styling

### Help Tours

Each help tour is a YAML file; `backend/configs/tours/default.yaml` shows the format and lists
the possible targets. An app chooses its tour in its app config:

```yaml
app:
  tour: my-tour  # tours/my-tour.yaml
```

Apps without `app.tour` use the tour of `app_configs/default.yaml`, if set there, else the
default tour. `components.helpTour: false` switches the tour off.

To keep tours outside of `backend/configs`, set `TOUR_DIR` to another folder (see
`docker-compose.prod.yml`). The backend looks for, in this order:

1. `TOUR_DIR/<app.tour>.yaml`
2. `TOUR_DIR/default.yaml`
3. the built-in `backend/configs/tours/default.yaml`

A missing or invalid file is skipped with a warning in the backend log (no warning if
`TOUR_DIR` just has no `default.yaml`). Changes take effect on the next page load.

## User Administration

Users, groups, protected layers/projects and saved map settings live in a database.
The schema is the one used by the AngularJS bielefeldGEOCLIENT, so both applications
can work on the same user data.

### Database

- `DATABASE_URL` selects the database (any SQLAlchemy URL, e.g. `postgresql://...`; the
  PostgreSQL driver is psycopg 3). A new PostgreSQL database needs the PostGIS extension
  (`CREATE EXTENSION postgis`) before `alembic upgrade head`; an AngularJS database has it.
- Without it, a local SQLite file `data/munimap.sqlite` is used, created and updated with
  `alembic upgrade head` on every start:
  - `docker compose up`: inside the Docker volume `user-db` (mounted at `/app/data`), so it
    works whatever your user id. To inspect it, copy it out with
    `docker compose cp backend:/app/data/munimap.sqlite .` and open the copy in any SQLite
    tool; `docker compose down -v` deletes it.
  - `./start-dev.sh`: in `backend/data/` on your machine.
- Schema changes go through Alembic (`backend/munimap/alembic/`). The models only declare
  the columns the application uses, so `alembic revision --autogenerate` proposes dropping
  the others — review every generated migration before applying it.

### Protected layers and projects

Layers and projects are public unless protected in the admin interface. Protected ones are
visible to the admin group and to the groups assigned to them; the backend enforces this in
the config and catalog endpoints, the proxies and print. Changes in the admin interface apply
immediately. After changing protection directly in the database, restart the backend.

A layer with `directAccess: true` loads straight from its map server, so protecting it only
hides it from unauthorized users; the admin interface marks such layers.

### First start and lockouts

The admin interface needs a logged-in member of the admin group (`ADMIN_GROUP`). When no such user
exists, the backend says so in its log at startup. Two commands help from the shell
of the backend (they act on the database `DATABASE_URL` points to):

```sh
# Create a user (asks for the password) and add it to the admin group.
# An existing user keeps its password and is only added to the group.
flask create-admin <name>

# Set a new password and reset the failed login attempts (unlocks the account)
flask set-password <name>
```

With Docker: `docker compose exec backend flask create-admin <name>`
(add `-f docker-compose.prod.yml` in production).

Users locked out after too many failed logins can also unlock themselves via
password recovery, provided their account has an e-mail address.

### Settings

Set these as environment variables (see `docker-compose.prod.yml`); keep the values
out of the repository.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | User database |
| `SECRET_KEY` | Signs the login cookies; a stable random value, the same for all workers |
| `SESSION_COOKIE_SECURE` | `true` when served over HTTPS |
| `PUBLIC_URL` | Base URL for links in password recovery mails |
| `ADMIN_GROUP` | Group whose members administrate and see all protected layers and projects (default `mm_admin`) |
| `MAX_INVALID_LOGIN_ATTEMPTS` | Failed logins before an account is locked (default `3`) |
| `MAPFISH_PRINT_URL` | MapFish Print server (default `http://munimap-print:8080`, the compose service) |
| `MAIL_SERVER`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_USE_TLS`, `MAIL_USE_SSL`, `MAIL_DEFAULT_SENDER` | Outgoing mail; without `MAIL_SERVER`, mails are only logged |

To try password recovery locally without a mail server: request a link at
`/password/forgot`, then take it from the log (`docker compose logs backend`). The dev
compose file sets `PUBLIC_URL=http://localhost:5173`, so the link opens through the Vite
server.

## Tech Stack

- **Frontend**: SvelteKit 2, Svelte 5, TypeScript, OpenLayers 10
- **Backend**: Flask, Python 3.14, Flask-SQLAlchemy, Flask-Login, Alembic, psycopg 3
- **Production**: nginx, gunicorn
- **Containerization**: Docker, Docker Compose
