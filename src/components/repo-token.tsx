/** Token für einen Repo-Server: hinterlegen, entsperren, mit Passwort schützen, entfernen. */
import { $, component$, useSignal, useTask$ } from '@qwik.dev/core';
import type { QRL, Signal } from '@qwik.dev/core';

import type { RealmState } from '../lib/actions';
import {
  NEED_PASSWORD,
  forgetRepoToken,
  forgetTokenPassword,
  lockRepoTokens,
  setRepoToken,
  unlockRepoTokens,
} from '../lib/actions';
import { serverName, tokenPageUrl } from '../lib/repo';
import type { Server } from '../lib/repo';
import { isLocked } from '../lib/tokens';

/** In der Desktop-App würde ein Link die App selbst wegnavigieren, dort nur Text zeigen. */
const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Mindestlänge für ein neues Passwort. */
const MIN_PASSWORD = 8;

/** Prüft ein neues Passwort samt Wiederholung. Liefert eine Fehlermeldung oder ''. */
function checkNewPassword(pw: string, repeat: string) {
  if (pw.length < MIN_PASSWORD) return `Das Passwort braucht mindestens ${MIN_PASSWORD} Zeichen.`;
  if (pw !== repeat) return 'Die beiden Passwörter sind verschieden.';
  return '';
}

/** Passwortfeld(er): eins zum Entsperren, zwei beim Festlegen. */
const PasswordFields = (props: {
  id: string;
  isNew: boolean;
  pw: Signal<string>;
  repeat: Signal<string>;
}) => (
  <>
    <label class="f" for={`${props.id}-pw`}>
      {props.isNew ? 'Neues Passwort für Tokens' : 'Passwort für Tokens'}
    </label>
    <input
      class="inp"
      id={`${props.id}-pw`}
      type="password"
      autoComplete={props.isNew ? 'new-password' : 'current-password'}
      maxLength={200}
      bind:value={props.pw}
    />
    {props.isNew && (
      <>
        <label class="f" for={`${props.id}-pw2`}>
          Passwort wiederholen
        </label>
        <input
          class="inp"
          id={`${props.id}-pw2`}
          type="password"
          autoComplete="new-password"
          maxLength={200}
          bind:value={props.repeat}
        />
      </>
    )}
  </>
);

/**
 * Token für einen Server: zeigt, ob einer hinterlegt ist, und nimmt einen neuen entgegen.
 * Mit `open` ist das Eingabefeld gleich offen (etwa wenn ein privates Repo nicht lesbar war).
 */
export const RepoToken = component$<{
  state: RealmState;
  server: Server;
  /** Eingabefeld gleich offen. */
  open?: boolean;
  /** Kurz, ohne Ersetzen/Entfernen (beim Gründen). */
  compact?: boolean;
  /** Nach dem Speichern oder Entsperren, etwa um das Repo erneut zu prüfen. */
  onSaved$?: QRL<() => unknown>;
}>(({ state, server, open, compact, onSaved$ }) => {
  const editing = useSignal(!!open);
  const value = useSignal('');
  const pw = useSignal('');
  const repeat = useSignal('');
  const error = useSignal('');
  const busy = useSignal(false);
  /** Desktop ohne Schlüsselbund: doch ein Passwort nötig. */
  const askPw = useSignal(false);
  /** „Passwort vergessen“ wartet auf Bestätigung. */
  const confirmForget = useSignal(false);
  // Scheitert z. B. die Prüfung beim Gründen, das Feld öffnen (Eingetipptes bleibt stehen).
  useTask$(({ track }) => {
    if (track(() => open)) editing.value = true;
  });

  const ts = state.tokens;
  const login = ts?.logins[server.origin];
  const has = login != null;
  // Liest den Speicher, hängt aber über `ts` am Zustand und wird bei jeder Änderung neu bestimmt.
  const locked = has && !!ts?.locked && isLocked(server.origin);
  const name = serverName(server);
  const who = login ? ` (${login})` : '';
  const github = server.kind === 'github';
  const id = `token-${server.origin.replace(/\W+/g, '-')}`;
  const app = inTauri();

  const reset = $(() => {
    pw.value = '';
    repeat.value = '';
    error.value = '';
  });

  if (has && locked && !editing.value) {
    return (
      <div class="token">
        <small>
          Token für {name}
          {who} ist mit deinem Passwort verschlüsselt. Entsperre ihn einmal für diesen Tab.
        </small>
        <form
          class="token-pw"
          preventdefault:submit
          stoppropagation:submit
          onSubmit$={async () => {
            if (busy.value) return;
            busy.value = true;
            error.value = '';
            const e = await unlockRepoTokens(state, pw.value);
            busy.value = false;
            if (e) {
              error.value = e;
              return;
            }
            await reset();
            await onSaved$?.();
          }}
        >
          <PasswordFields id={`${id}-unlock`} isNew={false} pw={pw} repeat={repeat} />
          <div class="row gap-top-sm">
            <button class="btn sm" type="submit" disabled={busy.value || !pw.value}>
              {busy.value ? 'Einen Moment …' : 'Entsperren'}
            </button>
          </div>
          {error.value && (
            <p class="hint bad" role="alert">
              {error.value}
            </p>
          )}
        </form>
        {confirmForget.value ? (
          <div class="token-forget">
            <small>
              Alle mit dem Passwort verschlüsselten Tokens löschen? Du hinterlegst sie danach neu.
            </small>
            <div class="row gap-top-sm">
              <button
                class="btn sm"
                type="button"
                onClick$={async () => {
                  forgetTokenPassword(state);
                  confirmForget.value = false;
                  await reset();
                }}
              >
                Tokens löschen
              </button>
              <button
                class="btn ghost sm"
                type="button"
                onClick$={() => (confirmForget.value = false)}
              >
                Abbrechen
              </button>
            </div>
          </div>
        ) : (
          <small>
            <button class="linkbtn" type="button" onClick$={() => (confirmForget.value = true)}>
              Passwort vergessen?
            </button>
          </small>
        )}
      </div>
    );
  }

  if (has && !editing.value) {
    return (
      <div class="token">
        <small>
          Token für {name}
          {who}
          {compact ? ' ist hinterlegt.' : ': Meilensteine lassen sich hier abhaken und anlegen.'}
        </small>
        {!compact && (
          <div class="row gap-top-sm">
            <button class="btn ghost sm" type="button" onClick$={() => (editing.value = true)}>
              Token ersetzen
            </button>
            <button
              class="btn ghost sm"
              type="button"
              onClick$={() => forgetRepoToken(state, server)}
            >
              Token entfernen
            </button>
            {ts?.unlocked && ts.hasPassword && !app && (
              <button class="btn ghost sm" type="button" onClick$={() => lockRepoTokens(state)}>
                Sperren
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (!editing.value) {
    return (
      <div class="token">
        <small>
          Ohne Token nur lesend und nur öffentliche Repos.{' '}
          <button class="linkbtn" type="button" onClick$={() => (editing.value = true)}>
            Token für {name} hinterlegen
          </button>
        </small>
      </div>
    );
  }

  // Im Browser braucht jeder Token das Passwort, solange nicht entsperrt. In der Desktop-App nur
  // ohne Schlüsselbund (dann meldet das Speichern NEED_PASSWORD).
  const needPw = (!app && !ts?.unlocked) || askPw.value;
  const newPw = needPw && !ts?.hasPassword;

  return (
    <form
      class="token"
      preventdefault:submit
      // Steht beim Gründen in dessen Formular: Speichern soll nicht auch dort absenden.
      stoppropagation:submit
      onSubmit$={async () => {
        if (busy.value) return;
        if (newPw) {
          const bad = checkNewPassword(pw.value, repeat.value);
          if (bad) {
            error.value = bad;
            return;
          }
        } else if (needPw && !pw.value) {
          error.value = 'Bitte das Passwort für deine Tokens eingeben.';
          return;
        }
        busy.value = true;
        error.value = '';
        const e = await setRepoToken(state, server, value.value, needPw ? pw.value : undefined);
        busy.value = false;
        if (e === NEED_PASSWORD) {
          askPw.value = true;
          error.value = 'Kein Schlüsselbund gefunden. Schütze den Token mit einem Passwort.';
          return;
        }
        if (e) {
          error.value = e;
          return;
        }
        value.value = '';
        await reset();
        editing.value = false;
        await onSaved$?.();
      }}
    >
      <label class="f" for={id}>
        Token für {name}
      </label>
      <input
        class="inp"
        id={id}
        type="password"
        autoComplete="off"
        spellcheck={false}
        placeholder={github ? 'github_pat_…' : 'Zugriffstoken'}
        maxLength={400}
        bind:value={value}
      />
      {needPw && <PasswordFields id={id} isNew={newPw} pw={pw} repeat={repeat} />}
      <div class="row gap-top-sm">
        <button class="btn sm" type="submit" disabled={busy.value || !value.value.trim()}>
          {busy.value ? 'Prüfe …' : 'Speichern'}
        </button>
        <button
          class="btn ghost sm"
          type="button"
          onClick$={async () => {
            editing.value = false;
            value.value = '';
            await reset();
          }}
        >
          Abbrechen
        </button>
      </div>
      {error.value && (
        <p class="hint bad" role="alert">
          {error.value}
        </p>
      )}
      <p class="hint">
        {github ? (
          <>
            Auf GitHub einen{' '}
            {app ? (
              'Fine-grained Token'
            ) : (
              <a href={tokenPageUrl(server)} target="_blank" rel="noopener noreferrer">
                Fine-grained Token
              </a>
            )}{' '}
            erstellen, mit Zugriff auf die Repos und der Berechtigung <b>Issues: Read and write</b>{' '}
            (darunter fallen Meilensteine).
          </>
        ) : (
          <>
            In Gitea unter{' '}
            {app ? (
              'Einstellungen → Anwendungen'
            ) : (
              <a href={tokenPageUrl(server)} target="_blank" rel="noopener noreferrer">
                Einstellungen → Anwendungen
              </a>
            )}{' '}
            einen Token mit <b>issue: Lesen und Schreiben</b>, <b>repository: Lesen</b> und{' '}
            <b>user: Lesen</b> erstellen.
          </>
        )}{' '}
        {needPw
          ? newPw
            ? 'Er wird mit dem Passwort verschlüsselt und bleibt auf diesem Gerät. Das Passwort gilt für alle Tokens hier und wird nirgends gespeichert: Vergessen heißt, die Tokens neu zu hinterlegen. Die App fragt einmal pro Tab danach.'
            : 'Er wird mit deinem Passwort verschlüsselt und bleibt auf diesem Gerät.'
          : app
            ? 'Er kommt in den Schlüsselbund des Systems und bleibt auf diesem Gerät.'
            : 'Er wird verschlüsselt und bleibt auf diesem Gerät.'}{' '}
        Nicht in Export oder Abgleich.
      </p>
    </form>
  );
});
