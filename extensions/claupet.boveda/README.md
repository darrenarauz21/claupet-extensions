# Keyward - Bóveda

Sus contraseñas, claves de API y notas seguras, cifradas en su equipo. Usted las ve y las copia; Claude Code, Codex, Gemini
CLI, Copilot CLI y OpenCode pueden usar las que usted permita, pero ninguna herramienta les devuelve un valor.

## Lo que hace usted

En el box Extensiones de Claupet Console (2.8.6 o más nuevo):

- **Ver y copiar.** Todo lo secreto sale oculto. Lo que se ve se vuelve a ocultar solo, y lo que se copia se borra del
  portapapeles a los segundos. En Windows, lo copiado no entra en el historial (Win+V) ni en el portapapeles en la nube.
- **Tres tipos de entrada:** acceso, clave de API y nota segura, con carpeta, favoritas, notas y campos propios. Buscador y
  generador de contraseñas.
- **Código de verificación** de un acceso (TOTP), con su cuenta atrás. Se calcula en su equipo con la clave que da el sitio.
- **Salud:** lo repetido, lo débil, lo que lleva más de un año sin cambiar, lo que usted pidió cambiar cada tanto y lo que
  vence. Nada se envía a internet: no dice si una contraseña se filtró.
- **Contraseñas anteriores:** las últimas 5 de cada entrada (ninguna, 3, 5 o 10), para verlas, copiarlas o volver a una.
- **Historial** de lo que hicieron los agentes, de 10 en 10 y con filtros. Se guardan 90 días (o 30, o un año) y como mucho
  los últimos 500 usos; lo demás se borra solo.
- **Papelera de 30 días.**
- **Exportar** un respaldo cifrado con una frase de paso (`.keyward`, en Descargas): entradas con sus permisos, contraseñas
  anteriores, papelera y carpetas. No lleva el historial de usos, el PIN ni los códigos de recuperación. La app Keyward no
  lo abre.
- **Importar** ese respaldo, uno de la app Keyward (`.klbk`, que no trae las carpetas) o un `.env`. Lo que ya está no se
  cambia.
- **Windows Hello**, si lo quiere, para abrir la Bóveda con su huella, su cara o el PIN de Windows. En la isla se sigue
  escribiendo el PIN de la Bóveda.
- **PIN o contraseña**, si lo quiere. Se pide al abrir la Bóveda, que se cierra sola cuando no se usa, y también cuando un
  agente quiera usar una clave. Cada parte se apaga por separado. A las cinco fallas hay que esperar un minuto. Si lo
  olvida, hay seis códigos de recuperación de un solo uso.

## Lo que pueden los agentes

Cada entrada dice qué agentes pueden usarla:

- **Ninguno** (los accesos y las notas empiezan así): ni siquiera se les dice que existe.
- **Con permiso** (las claves de API empiezan así): la isla le pregunta a usted la primera vez en cada sesión. Con el PIN
  encendido para los agentes, lo escribe usted ahí; vale mientras la sesión siga abierta y como mucho unas horas (8, si no
  lo cambia). Otra clave en la misma sesión solo pide permitirla.
- **Sin preguntar:** solo con el PIN de los agentes apagado.

También le preguntan antes de reemplazar, quitar o revocar un valor, sumar hosts, alargar la caducidad o usar una clave sin
preguntar. La clave de los códigos de verificación de un acceso no la ven ni la cambian. Una entrada vencida no se usa, y lo que vence en 14 días se avisa.

| Herramienta | Qué hace |
|---|---|
| `vault_list` | Las entradas que el agente puede usar: nombres, campos y tipos, hosts y caducidad |
| `vault_create`, `vault_update_fields` | Crear y cambiar entradas con campos libres (`text`, `multiline`, `json`, `file`, `url`, `number`, `totp`) |
| `vault_generate` | Una contraseña o un token nuevo en un campo |
| `vault_request_value` | La persona escribe el valor en la isla |
| `vault_import_env` | Las variables de un `.env`, agrupadas por prefijo |
| `vault_http` | Un pedido HTTP a un host de la entrada, con `{{CAMPO}}` en cabeceras o cuerpo y firma HMAC, AWS SigV4 o HTTP Message Signatures |
| `vault_run` | Un comando con los campos en el entorno (`file` y `json` como archivo temporal que se borra al terminar) |
| `vault_test` | Probar una clave: OpenAI, Anthropic, GitHub, Stripe, Postgres, MySQL, SMTP o SSH |
| `vault_revoke` | Borrar los valores de una entrada; las contraseñas anteriores quedan, solo para usted |

Lo que vuelve de un pedido o un comando sale con los valores tapados (tal cual, en base64, hexadecimal o en una dirección).
Un agente que transforma un valor a propósito puede sacarlo de un comando: por eso usted ve el comando antes de permitirlo.

## Cómo está hecha

- **Broker** (`broker.js`): la habilidad que Claupet abre con la app. Tiene la bóveda, pregunta en la isla y anota cada uso.
- **Servidor MCP** (`server.js`): el que arranca cada agente. No guarda nada: le pasa los pedidos al broker por un canal
  local (una tubería con nombre en Windows, un socket de Unix en los demás) con un token que cambia cada vez.
- **Pantalla** (`ui/index.html`, `lib/screen.js`): lo único por donde sale un valor, y solo hacia Claupet Console.
- **Archivo**: `boveda.json` en los datos de la extensión, sellado con AES-256-GCM. Sin PIN, la llave la protege el
  sistema: DPAPI en Windows, el Llavero en macOS y el Secret Service en Linux (`secret-tool`). Con PIN, además hace falta el
  PIN (scrypt) o un código de recuperación. Windows Hello abre otra copia de la llave, sellada con una firma que Windows
  solo da después de reconocer a la persona.
- **Registro de uso**: `registro-uso.jsonl`, con el agente, la sesión, la carpeta, qué hizo, para qué y cómo salió. Nunca un
  valor. Tiene límite de días y de usos. `/boveda` muestra los últimos.

Qué protege y qué no: sin PIN, cualquier programa que corra con su cuenta puede pedirle la llave al sistema. Con PIN no
basta con eso, pero un PIN de seis números se puede adivinar probando desde su propia cuenta con mucho tiempo: una
contraseña larga, no. Los nombres de las claves que los agentes pueden usar se leen sin el PIN; los de las demás, no.

Probada en Windows; en macOS y Linux está sin probar. Necesita [Node.js](https://nodejs.org) 20 o más nuevo, sin
dependencias. El generador, la fortaleza y el formato del cifrado vienen de Keyward.

---

# Keyward - Vault

Your passwords, API keys and secure notes, encrypted on your computer. You see and copy them; agents may use the ones you
allow, but no tool ever returns a value.

**You**, in Claupet Console (2.8.6 or newer): reveal and copy secrets (they hide again, and the clipboard is cleared after a
few seconds and kept out of the Windows history), three kinds of entries (login, API key, secure note) with folders,
favorites, notes and your own fields, search, a password generator, verification codes (TOTP), a health page (repeated, weak,
old or expiring; nothing is sent to the internet), previous passwords (the last 5 of each entry by default), a history of what
agents did (90 days and 500 uses at most by default), a 30-day trash, an encrypted backup (`.keyward`, saved in Downloads) and
import from it, from a Keyward app backup (`.klbk`, without its folders) or from a `.env`. A PIN or password is optional: it is asked to open the vault, which locks itself
when idle, and when an agent wants to use a secret. Five wrong tries make you wait a minute; six single-use recovery codes
open it if you forget it. On Windows you can also open it with Windows Hello.

**Agents** only see entries you let them use; logins and notes start hidden from them. The island asks you the first time in
each session. With the PIN turned on for agents, you type it there: it holds while the session stays open, up to a few hours
(8 by default). They also ask before replacing or removing a value, adding hosts, extending the expiry or using a secret
without asking. They can list, create, generate, request, import, test and revoke secrets, and use them in HTTP requests
(with HMAC, AWS SigV4 or HTTP Message Signatures) and commands, with values masked in what comes back.

**What it protects against:** the file is sealed with AES-256-GCM. Without a PIN its key is kept by the system (DPAPI,
Keychain or Secret Service), so any program running as you can ask for it. With a PIN that is not enough, but a six-digit
PIN can be guessed from your own account given a lot of time; a long password cannot. The names of the secrets agents may use
can be read without the PIN; the rest cannot.

Needs Node.js 20 or newer. Tested on Windows; untested on macOS and Linux.
