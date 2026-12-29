// oxlint-disable effecttsgo/node-builtin-import -- Build configs read this before any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { hashSource } from "generaltranslation/id";

/**
 * This fork's name. Sources keep upstream's "T3 Code" so upstream changes merge cleanly, and the
 * production builds swap the name in the text a person reads.
 */
export const APP_NAME = "Slyme";

// Upstream's own things, and markers that another version or machine compares by text.
const KEPT_PHRASES = [
  // The phone apps, their stores, and the hosted site belong to T3 Code.
  "T3 Code on your phone",
  "T3 Code app for iPhone",
  "T3 Code phone app",
  "Get T3 Code",
  "· T3 Code ${device",
  // Reports, usage data, and stars go to the T3 team.
  "report about T3 Code and send",
  "report T3 Code problems",
  "T3 Code problem and helps",
  "T3 Code's logs and source here, and asks",
  "T3 Code collects",
  "T3 Code is open source",
  "Enjoying T3 Code",
  "helps T3 Code grow",
  "people in T3 Code",
  "Everyone in T3 Code",
  "people spent in T3 Code",
  "T3 Code Wrapped",
  // Names registered with another service or program.
  "T3 Code for GitHub",
  "Disconnect T3 Code in ChatGPT",
  "T3 Code SnapShots",
  "T3 Code Snapshot",
  "T3 Code GNOME extension",
  // Text that code matches: client labels, file markers, and earlier profile folders.
  '"T3 Code · ',
  "[T3 Code",
  "Added by T3 Code",
  "Written by T3 Code",
  // Sent to an agent.
  "review it in T3 Code",
];

const escaped = (text: string) =>
  text.replaceAll(/[$()*+.?[\\\]^{|}]/g, "\\$&").replaceAll(" ", "\\s+");
// A message's context is part of its catalog key and is never shown.
const CONTEXT = String.raw`\bcontext(?:=|:\s*)"[^"\n]*"`;
const NAME = new RegExp(
  `(${CONTEXT}|${KEPT_PHRASES.map(escaped).join("|")})|\\bT3\\s+Code\\b`,
  "g",
);
// On the server these are identities: client names, Git authors, and names of remote agents.
const SERVER_IDENTITY = /("T3 Code"|`T3 Code \$\{)/;

const renameText = (text: string): string =>
  text.replaceAll(NAME, (match, kept: string | undefined) =>
    kept === undefined ? APP_NAME : match,
  );

const CATALOG = /[\\/]src[\\/]i18n[\\/]translations[\\/][^\\/]+\.json$/;
const CLIENT_SOURCE =
  /[\\/](?:apps[\\/](?:web|desktop)|packages[\\/](?:client-runtime|contracts|shared))[\\/]src[\\/].*\.(?:html|tsx?)$/;
// Prompt text, and names or scripts that must match what an earlier version wrote.
const CLIENT_KEPT =
  /[\\/](?:contracts[\\/]src[\\/]orchestrationV2|shared[\\/]src[\\/]themeCss|desktop[\\/]src[\\/]app[\\/]Desktop(?:CliShim|LegacyLocalStorage|LinuxUrlHandler|UserData))\.ts$/;
// Only text that reaches the UI. Agent instructions, MCP tools and the `t3` CLI keep the name.
const SERVER_SOURCE = new RegExp(
  [
    String.raw`apps/server/src/(?:provider|persistence|desktopUpdate|issue|usage|mcpApps)/`,
    String.raw`apps/server/src/orchestration-v2/(?:Orchestrator|ProviderTurnStartService|RestartContinuation|UserFacingErrors)\.ts$`,
    String.raw`apps/server/src/cloud/(?:ConnectReachability|relayResponse|selfUpdate)\.ts$`,
    String.raw`apps/server/src/(?:httpResponseErrorGuard|serverOwnership|speech/http|peer/PeerLinks|peer/PeerThreadRelay|project/ManagedProjectFolders)\.ts$`,
    String.raw`packages/provider-[^/]+/src/(?:settings|server/(?:adapter|compatibility|failure|maintenanceResolver|sdk|status|usageLimits|v2/adapter))\.ts$`,
    String.raw`packages/source-control-[^/]+/src/server/`,
  ].join("|"),
);

type Catalog = Readonly<Record<string, unknown>>;

const readCatalog = (path: string): Catalog => JSON.parse(NodeFS.readFileSync(path, "utf8"));

/** Maps the key of each English message that holds the name to its key once renamed. */
function renamedKeys(english: Catalog): ReadonlyMap<string, string> {
  const keys = new Map<string, string>();
  for (const [key, message] of Object.entries(english)) {
    const text = JSON.stringify(message);
    const renamed = renameText(text);
    if (renamed === text) continue;
    const dataFormat = (["MESSAGE_TREE", "JSX"] as const).find(
      (format) => hashSource({ source: message as never, dataFormat: format }) === key,
    );
    if (dataFormat === undefined) {
      throw new Error(`Cannot rename message ${key}, its key does not match its text: ${text}`);
    }
    keys.set(key, hashSource({ source: JSON.parse(renamed) as never, dataFormat }));
  }
  return keys;
}

function renameCatalog(path: string, code: string): string {
  const keys = renamedKeys(readCatalog(NodePath.join(NodePath.dirname(path), "en.json")));
  const catalog = JSON.parse(code) as Catalog;
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(catalog).map(([key, message]) => {
        const renamedKey = keys.get(key);
        return renamedKey === undefined
          ? [key, message]
          : [renamedKey, JSON.parse(renameText(JSON.stringify(message)))];
      }),
    ),
  );
}

/** Renames the app in a server file or embedded page, except where the name is an identity. */
export const renameServerText = (code: string): string =>
  code
    .split(SERVER_IDENTITY)
    .map((text, index) => (index % 2 === 0 ? renameText(text) : text))
    .join("");

/** Build plugin for Vite and Rolldown. List it before GT's plugin, which hashes the messages. */
export function appNamePlugin(target: "client" | "server") {
  return {
    name: "t3code:app-name",
    transform: {
      // GT's plugin asks for the same order, so the list decides between the two.
      order: "pre" as const,
      handler(code: string, id: string) {
        const path = id.split("?", 1)[0]!;
        let renamed = code;
        if (target === "server") {
          if (SERVER_SOURCE.test(path.replaceAll("\\", "/"))) renamed = renameServerText(code);
        } else if (CATALOG.test(path)) {
          renamed = renameCatalog(path, code);
        } else if (CLIENT_SOURCE.test(path) && !CLIENT_KEPT.test(path)) {
          renamed = renameText(code);
        }
        return renamed === code ? null : { code: renamed, map: null };
      },
    },
    transformIndexHtml: { order: "pre" as const, handler: (html: string) => renameText(html) },
  };
}
