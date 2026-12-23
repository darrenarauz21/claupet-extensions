# Keyward - Bóveda

Claves que los agentes usan sin leerlas. Claude Code, Codex, Gemini CLI, Copilot CLI y OpenCode pueden guardar,
generar, pedir e importar claves, pero ninguna herramienta les devuelve un valor.

- **Broker** (`broker.js`): la habilidad que Claupet abre con la app. Tiene la bóveda abierta, le pregunta a la persona
  en la isla y anota cada uso.
- **Servidor MCP** (`server.js`): el que arranca cada agente. No guarda nada: le pasa los pedidos al broker por un canal
  local (una tubería con nombre en Windows, un socket de Unix en los demás) con un token que cambia cada vez.
- **Bóveda**: `boveda.json` en los datos de la extensión, sellada con AES-256-GCM. Su llave la protege el sistema:
  DPAPI en Windows, el Llavero en macOS y el Secret Service en Linux (`secret-tool`).
- **Registro de uso**: `registro-uso.jsonl`, con el agente, la sesión, la carpeta, qué hizo, para qué y cómo salió.
  Nunca un valor. `/boveda` muestra los últimos.

- **Pantalla** (`ui/index.html`, `lib/screen.js`): en el box Extensiones de Claupet Console (2.8.5 o más nuevo). La persona
  ve sus claves, las crea, las reemplaza, decide si se usan sin preguntar y mira los últimos usos. Lo que se escribe va al
  broker y no vuelve: la pantalla tampoco recibe valores.

Herramientas, ninguna devuelve un valor:

| Herramienta | Qué hace |
|---|---|
| `vault_list` | Las entradas: nombres, campos y tipos, hosts y caducidad |
| `vault_create`, `vault_update_fields` | Crear y cambiar entradas con campos libres (`text`, `multiline`, `json`, `file`, `url`, `number`, `totp`) |
| `vault_generate` | Una contraseña o un token nuevo en un campo |
| `vault_request_value` | La persona escribe el valor en la isla |
| `vault_import_env` | Las variables de un `.env`, agrupadas por prefijo |
| `vault_http` | Un pedido HTTP a un host de la entrada, con `{{CAMPO}}` en cabeceras o cuerpo y firma HMAC, AWS SigV4 o HTTP Message Signatures |
| `vault_run` | Un comando con los campos en el entorno (`file` y `json` como archivo temporal que se borra al terminar) |
| `vault_test` | Probar una clave: OpenAI, Anthropic, GitHub, Stripe, Postgres, MySQL, SMTP o SSH |
| `vault_revoke` | Borrar los valores de una entrada |

Lo que pide permiso en la isla: reemplazar, quitar o revocar un valor que ya estaba, sumar hosts, pasar la política a
`allow` o crear una entrada con ella y, con la política `ask` (la de entrada), el primer uso de cada entrada en cada
sesión. Ese permiso vale para lo que quede de la sesión. Una entrada vencida no
se usa, y lo que vence en 14 días se avisa. Lo que vuelve de un pedido o un comando sale con los valores tapados (tal
cual, en base64, hexadecimal o en una dirección). Un agente que transforma un valor a propósito puede sacarlo de un
comando: por eso la persona ve el comando antes de aprobar.

Probada en Windows; en macOS y Linux está sin probar.

Necesita [Node.js](https://nodejs.org) (sin dependencias). El generador, la fortaleza y el formato del cifrado vienen de
Keyward.

---

# Keyward - Vault

Secrets your agents use without reading them. A broker that Claupet starts with the app keeps the vault open, asks the
person on the island and logs every use; each agent's MCP server only forwards requests to it over a local channel. The
vault is sealed with AES-256-GCM and its key is protected by the system (DPAPI, Keychain or Secret Service). Agents can
list, create, generate, request, import, test and revoke secrets, and use them in HTTP requests (with HMAC, AWS SigV4 or
HTTP Message Signatures) and commands, with values masked in what comes back; no tool returns a value. In Claupet Console
(2.8.5 or newer) it has its own screen to see, create and replace secrets and check their last uses; it never gets a value either. Needs Node.js. Tested on
Windows; untested on macOS and Linux.
