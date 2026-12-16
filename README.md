# ha-homeapi

Home Assistant integration for [HomeAPI](https://github.com/Jaimee007/HomeAPI), the weekly meal menu API. It talks to
the API over the local network (no Cloudflare Tunnel needed) and gives Home Assistant:

- a **card** with a two-week grid (tap a lunch or dinner to pick a dish), a dish manager (search, create, edit,
  delete; ingredients are picked from the existing ones or created on the spot), an ingredient manager, a category manager and a **Bring!** tab (send the shopping to Bring!, and view and
  edit the Bring! list);
- a **calendar** (`calendar.homeapi_menu`) with one event per meal;
- **sensors** for today's and tomorrow's lunch and dinner, and the number of dishes and categories;
- **services** to do the same from automations, scripts or voice.

## Installation (HACS)

1. In HACS open the three-dot menu, choose **Custom repositories** and add
   `https://github.com/Jaimee007/ha-homeapi` with category **Integration**.
2. Install **HomeAPI** and restart Home Assistant.

## Configuration

Add the integration in **Settings > Devices & services > Add integration > HomeAPI** and enter the LOCAL address of
the API (for example `http://192.168.0.16:8000`) and its API key. The connection and the key are checked before the
entry is created. Use **Reconfigure** on the entry to change either later. Only one entry can exist.

Give the API server a fixed IP (a DHCP reservation in the router), otherwise the address will stop working the day
the lease changes.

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
| `homeapi.enviar_a_bring` | `plato_ids`, `entity_id` (the Bring! `todo` list); answers `anadidos` (names) |

Changing one meal of a day never clears the other: the integration reads the day first and sends both.

## Development

```
pip install -r requirements-dev.txt
python -m pytest                      # client, models, menu logic (no Home Assistant needed)
node --test tests/frontend/homeapi-layout.test.mjs
```

All behaviour lives in `custom_components/homeapi/logic/` and is tested against an in-process fake of the API
(`tests/fakes.py`). The Home Assistant modules (`__init__.py`, `config_flow.py`, `coordinator.py`, `sensor.py`,
`calendar.py`) only wire it up.
