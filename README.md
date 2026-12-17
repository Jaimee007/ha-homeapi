# ha-homeapi

Home Assistant integration that keeps the weekly meal menu **inside Home Assistant**: no server, no API key, no
tunnel. The data lives in one SQLite file (`config/homeapi/menu.db`), so it is part of every Home Assistant backup. It gives:

- a **card** with a two-week grid (tap a lunch or dinner to pick a dish), a dish manager (search, create, edit,
  delete; ingredients are picked from the existing ones or created on the spot), an ingredient manager, a category manager and a **Bring!** tab (send the shopping to Bring!, and view and
  edit the Bring! list);
- a **calendar** (`calendar.homeapi_menu`) with one event per meal, and an optional one-way publication to **Google Calendar**;
- **sensors** for today's and tomorrow's lunch and dinner, and the number of dishes and categories;
- **services** to do the same from automations, scripts or voice.

## Installation (HACS)

1. In HACS open the three-dot menu, choose **Custom repositories** and add
   `https://github.com/Jaimee007/ha-homeapi` with category **Integration**.
2. Install **HomeAPI** and restart Home Assistant.

## Configuration

Add the integration in **Settings > Devices & services > Add integration > HomeAPI**. There is nothing to type.

### Bring in the data of the old HomeAPI server

The database of the old server has the same schema, so it is imported as it is (ids and the Google Calendar mapping
included, so the events already in Google keep being updated instead of duplicated):

1. Copy a consistent copy of the old database (`sqlite3 home_menu.db ".backup copia.db"`) to `config/homeapi/copia.db`.
2. Call the service `homeapi.importar_base_de_datos` with `fichero: homeapi/copia.db`. It refuses to overwrite existing
   data unless you pass `reemplazar: true`, and it never modifies the copy.

### Google Calendar (optional)

Off by default. In **Configure** (the entry's options) enable it, set the calendar id and put the service-account JSON at
`config/homeapi/google-service-account.json` (or change the path). Each planned meal becomes an event (lunch 14:00,
dinner 21:00, 60 minutes by default). It is one-way: edits made in Google are overwritten on the next sync of that
slot. Changes are queued in the database and published every 20 seconds, so a Google outage never fails a change and
pending work survives a restart. `homeapi.sincronizar_calendario` reconciles a whole month (`mes`, `ano`;
default: this month) and `homeapi.estado_calendario` reports pending work and recent failures.

Do not enable it here while another system (the old server) still writes to the same Google calendar.

### Ingredient pictures (optional)

The ingredient manager has a **Descargar imágenes de Bring!** button: it downloads the pictures of Bring!'s public catalog
once into `config/www/homeapi/items/` (about 1.5 MB, served as `/local/homeapi/items/`) and gives a picture to every
ingredient whose name matches. For the rest, the 🖼 button opens a search (accents and case ignored) to pick a similar
one. You can also drop your own PNG files into that folder: they show up in the search by file name. The pictures come from
an unofficial Bring! URL and are not part of this repository.

## The card

The integration serves the card itself, so no dashboard resource is needed:

```yaml
type: custom:homeapi-card
title: Menú semanal   # optional
bring_entity: todo.bring   # optional, see below
```

### Bring!

The **Bring!** tab has two parts:

- **Send to Bring!** ticks dishes planned from today on and adds their ingredients to the list. Quantities of an
  item already on the list are added up ("2" + "3" = "5", "500 g" + "250 g" = "750 g"), so sending the same dish twice
  doubles them.
- **Bring! list** shows the list and lets you add, edit, tick off and remove items.

Both need Home Assistant's own [Bring! integration](https://www.home-assistant.io/integrations/bring/), which exposes
each list as a `todo.*` entity; put the one you shop with in `bring_entity`. Nothing else is configured: HomeAPI is not
involved and no Bring! password is stored by this integration.

The card reads `sensor.homeapi_datos` and writes only through the `homeapi.*` services.

## Entities

| Entity | Meaning |
|---|---|
| `calendar.homeapi_menu` | Lunch (14:00-15:30) and dinner (21:00-22:00) of every loaded day |
| `sensor.homeapi_comida_de_hoy`, `sensor.homeapi_cena_de_hoy` | Today's meals (unknown when none is assigned) |
| `sensor.homeapi_comida_de_manana`, `sensor.homeapi_cena_de_manana` | Tomorrow's meals |
| `sensor.homeapi_platos`, `sensor.homeapi_categorias` | How many dishes and categories exist |
| `sensor.homeapi_datos` | The grid, the catalogs and the week summary, as attributes for the card |

The data is polled every 5 minutes and right after every change made through a service.

## Services

| Service | Fields |
|---|---|
| `homeapi.asignar_plato` | `fecha`, `momento` (`comida` / `cena`), `plato_id` |
| `homeapi.quitar_plato` | `fecha`, `momento` |
| `homeapi.mover_plato` | `fecha`, `momento`, `fecha_destino`, `momento_destino`; moves the meal, or swaps the two when the destination is taken |
| `homeapi.crear_plato` | `nombre`, optional `categorias` (ids), `ingredientes` (`[{ingredient_id, spec}]`), `pasos` |
| `homeapi.editar_plato` | `plato_id` plus any field of `crear_plato`; only the given ones change |
| `homeapi.borrar_plato` | `plato_id` |
| `homeapi.crear_categoria` / `homeapi.borrar_categoria` | `nombre` / `categoria_id` |
| `homeapi.crear_ingrediente` | `nombre` |
| `homeapi.editar_ingrediente` | `ingrediente_id`, `nombre` (renames it in every dish that uses it) |
| `homeapi.borrar_ingrediente` | `ingrediente_id` (it also disappears from the dishes that use it) |
| `homeapi.importar_base_de_datos` | `fichero` (relative to the config folder), `reemplazar`; answers the counts imported |
| `homeapi.sincronizar_calendario` / `homeapi.estado_calendario` | Google Calendar: queue a month (`mes`, `ano`) / report pending work and failures |
| `homeapi.descargar_imagenes` | Download Bring!'s ingredient pictures and assign the ones that match by name |
| `homeapi.buscar_imagenes` / `homeapi.asignar_imagen` | `texto` / `ingrediente_id`, `imagen` (empty removes it) |
| `homeapi.imagenes_para` / `homeapi.asignar_imagen_articulo` | `nombres` (answers the picture of each Bring! item) / `nombre`, `imagen` (empty goes back to the automatic one) |
| `homeapi.enviar_a_bring` | `plato_ids`, `entity_id` (the Bring! `todo` list); answers `anadidos` (names) |

Changing one meal of a day never clears the other.

## Development

```
pip install -r requirements-dev.txt
python -m pytest                      # store, calendar sync, images, menu logic (no Home Assistant needed)
node --test tests/frontend/homeapi-layout.test.mjs
```

All behaviour lives in `custom_components/homeapi/logic/` and is tested against a temporary SQLite file and a fake
Google client. The Home Assistant modules (`__init__.py`, `config_flow.py`, `coordinator.py`, `calendar_sync.py`,
`image_service.py`, `sensor.py`, `calendar.py`) only wire it up.
