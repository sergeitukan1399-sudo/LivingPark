# Living Park — таунхаусы в Комрате

Сайт комплекса Living Park (ул. Добровольского, 1, Комрат).

- `index.html` — главная страница (разметка, стили, скрипты)
- `plans.html` — страница планировок (выбор дома, этажи, отделка)
- `js/lp-i18n.js` — румынская версия: словарь RU→RO и переключатель RU | RO (выбор запоминается, ссылка `?lang=ro` сразу открывает румынский)
- `images/`, `video/`, `models/` — фото, рендеры, видеоотзыв, 3D-модель
- `rates.json` — средние ставки по ипотеке и Prima Casă для калькулятора (меняются без правки кода)

Дома, статусы и цены — массив `houses` в `window.LP` (`index.html`): статус free / reserved / sold / build, цена, отделка.
Приёмник заявок формы задаётся через `window.LP_LEAD_ENDPOINT` (в `<head>`): `/api/lead` Cloudflare Worker `living-park-leads`.

Cloudflare Worker `living-park-leads` собирается из этого репозитория (`wrangler.jsonc`): раздаёт сайт и принимает заявки `POST /api/lead`, пересылая их в Telegram (`worker/index.js`). Токен бота — только секрет `BOT_TOKEN` в панели Cloudflare; `CHAT_IDS` и `ALLOWED_ORIGINS` — в `wrangler.jsonc`.
