"use strict";
// Lo que la persona le permite a cada sesión de un agente, preguntado en la isla. Con el PIN también para los agentes, se
// escribe una vez por sesión y vale unas horas; mientras valga, otra clave solo pide permitirla. El PIN se cuenta junto
// con el de la pantalla: cinco fallas entre los dos y hay que esperar.
const { VaultError } = require("./vault");

const TRIES = 5;
const WAIT_MS = 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
// Claupet deja de esperar una respuesta a los 10 minutos: pasado este tiempo, un silencio no fue un «no».
const UNANSWERED_MS = 9.5 * 60 * 1000;
// Los límites de la isla (island/choose e island/ask) y de lo que ahí se cita de un agente.
const ISLAND = { title: 80, text: 1000, quote: 300, notice: 300 };

/** Un texto que escribió un agente, para citarlo: sin caracteres que lo escondan o lo cambien de orden, y en una línea. */
const plain = (text) => String(text ?? "").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ⏎ ").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").replace(/^[ ⏎]+|[ ⏎]+$/g, "");

/** Igual, y si es muy largo deja el principio y el final y dice cuánto falta: lo que importa puede ir al final. */
function quote(text, max) {
  const all = plain(text);
  if (all.length <= max) return all;
  const half = Math.floor(max / 2) - 10;
  return `${all.slice(0, half)} […${all.length - 2 * half}…] ${all.slice(-half)}`;
}

const clip = (text, max) => (text.length > max ? text.slice(0, max - 1) + "…" : text);

/** La persona dijo que no, o cerró la pregunta. */
class Declined extends VaultError {
  constructor() { super("The person did not allow it."); }
}

class Permits {
  constructor(broker, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
    Object.assign(this, { broker, sleep, left: TRIES, until: 0, checking: Promise.resolve() });
  }

  get clock() { return this.broker.now().getTime(); }

  /** Los segundos que faltan para poder volver a intentar. */
  get wait() { return Math.max(0, Math.ceil((this.until - this.clock) / 1000)); }

  /** Si el PIN que se escribió en esta sesión todavía vale. */
  live(session) {
    return session.grantedAt !== undefined && this.clock - session.grantedAt < this.broker.vault().settings.grant * HOUR_MS;
  }

  needsPin(session) { return this.broker.vault().agentsPin && !this.live(session); }

  /** Lo que abre la bóveda va de a uno: si no, el que termina cierra lo que otro acaba de abrir. */
  serial(work) {
    const mine = this.checking.then(work);
    this.checking = mine.catch(() => {});
    return mine;
  }

  /** Comprueba el PIN. Con `stay`, la bóveda queda abierta para la persona; sin él, solo lo de los agentes. */
  check(pin, stay) {
    return this.serial(async () => {
      if (this.wait) return false;
      const vault = this.broker.vault();
      const closed = vault.locked;
      if (await vault.unlock(pin)) {
        this.left = TRIES;
        if (closed && !stay) vault.relock(false);
        return true;
      }
      if (--this.left === 0) Object.assign(this, { left: TRIES, until: this.clock + WAIT_MS });
      return false;
    });
  }

  /** Lo que se le dice a quien falló. */
  wrong() {
    const { left } = this;
    return this.broker.say(`No es correcto. ${left === 1 ? "Queda 1 intento." : `Quedan ${left} intentos.`}`,
      `That is not right. ${left === 1 ? "1 try left." : `${left} tries left.`}`);
  }

  /** Pregunta en la isla. Si nadie estaba, vuelve a preguntar mientras la sesión siga conectada. Null: cerró la pregunta. */
  async ask(session, method, params) {
    for (;;) {
      if (session.closed) throw new Declined();
      const since = this.clock;
      let answer;
      try {
        answer = await this.broker.host.call(method, { ...params, title: clip(params.title, ISLAND.title), text: clip(params.text, ISLAND.text) });
      } catch (e) {
        throw new VaultError(`Could not ask the person: ${e.message}`);
      }
      if (session.closed) throw new Declined();
      const given = (method === "island/ask" ? answer?.text : answer?.choice) ?? null;
      if (given !== null || this.clock - since < UNANSWERED_MS) return given;
    }
  }

  /** Un aviso corto; que no salga no detiene nada. */
  notice(title, text) {
    Promise.resolve(this.broker.host.call("notice/show", { title: clip(title, ISLAND.title), text: clip(text, ISLAND.notice) }))
      .catch((e) => console.error(`notice/show: ${e.message}`));
  }

  /** Las preguntas de una sesión van una por una: dos pedidos a la vez no piden el PIN dos veces. */
  inTurn(session, work) {
    const mine = (session.turn ?? Promise.resolve()).then(work);
    session.turn = mine.catch(() => {});
    return mine;
  }

  /** Pide el PIN si a esta sesión le falta. Escribirlo es permitir lo que dice la pregunta. Devuelve si lo pidió. */
  async pin(session, title, text) {
    const say = (es, en) => this.broker.say(es, en);
    let wrong = "";
    while (this.needsPin(session)) {
      if (this.wait) {
        this.notice(say(`Espere ${this.wait} s para volver a intentar`, `Wait ${this.wait} s to try again`),
          say("El pedido queda esperando.", "The request keeps waiting."));
        await this.sleep(this.wait * 1000);
        wrong = "";
        continue;
      }
      const hours = this.broker.vault().settings.grant;
      const typed = await this.ask(session, "island/ask", {
        title,
        text: [wrong, text, say(`Vale para esta sesión, hasta ${hours} horas. El agente no ve la clave ni lo que usted escribe.`,
          `It holds for this session, up to ${hours} hours. The agent sees neither the secret nor what you type.`)].filter(Boolean).join(" "),
        placeholder: say("PIN o contraseña de la Bóveda", "Vault PIN or password"),
        secret: true,
        accept: say("Permitir", "Allow"),
        cancel: say("No permitir", "Don't allow"),
      });
      if (typed === null) this.refuse(session);
      if (!typed.trim()) continue;
      if (await this.check(typed, false)) {
        session.grantedAt = this.clock;
        session.approved.clear();
        return true;
      }
      wrong = this.wait ? "" : this.wrong();
    }
    return false;
  }

  refuse(session) {
    this.notice(this.broker.say("No se permitió", "Not allowed"), this.broker.say(`${session.client} sabe que usted dijo que no.`, `${session.client} knows you said no.`));
    throw new Declined();
  }

  /** Antes de crear o cambiar algo que no pierde nada: el PIN, si falta, y nada más. */
  enter(session, title, text) { return this.inTurn(session, () => this.pin(session, title, text)); }

  /** Algo que siempre decide la persona. */
  decide(session, title, text) { return this.inTurn(session, () => this.settle(session, title, text)); }

  async settle(session, title, text) {
    if (await this.pin(session, title, text)) return;
    const typed = this.broker.vault().agentsPin;
    const choice = await this.ask(session, "island/choose", {
      title,
      text: typed ? `${text} ${this.broker.say("Ya escribió su PIN en esta sesión.", "You already typed your PIN in this session.")}` : text,
      options: [{ id: "allow", label: this.broker.say("Permitir", "Allow") }, { id: "deny", label: this.broker.say("No permitir", "Don't allow") }],
      default: "deny",
    });
    if (choice !== "allow") this.refuse(session);
  }

  /** Antes de usar una entrada: la persona la permite una vez por sesión, salvo que se use sin preguntar. `what`: para qué. */
  use(session, entry, what, reason) {
    const { broker } = this;
    return this.inTurn(session, async () => {
      if (!this.needsPin(session) && (broker.vault().policyOf(entry) === "allow" || session.approved.has(entry.id))) return;
      const why = typeof reason === "string" && reason.trim() ? broker.say(` Motivo, según el agente: «${quote(reason, ISLAND.quote)}».`, ` Reason, according to the agent: “${quote(reason, ISLAND.quote)}”.`) : "";
      const held = broker.vault().agentsPin ? "" : broker.say(" Vale para esta sesión. El agente no ve la clave.", " It holds for this session. The agent does not see the secret.");
      await this.settle(session, broker.say(`${session.client} quiere usar ${entry.name}`, `${session.client} wants to use ${entry.name}`), `${what}.${why}${held}`);
      session.approved.add(entry.id);
      const hours = broker.vault().settings.grant;
      this.notice(broker.say("Permitido en esta sesión", "Allowed in this session"),
        broker.say(`${session.client} usa ${entry.name} sin ver el valor.`, `${session.client} uses ${entry.name} without seeing the value.`)
        + (broker.vault().agentsPin ? broker.say(` El PIN no se vuelve a pedir en ${hours} horas.`, ` The PIN is not asked again for ${hours} hours.`) : ""));
    });
  }
}

module.exports = { Permits, Declined, ISLAND, clip, plain, quote };
