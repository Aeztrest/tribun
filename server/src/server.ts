import * as http from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { formatEther, parseEther, isAddress, type Address } from "viem";
import {
  abi,
  chain,
  deployerAccount,
  deployment,
  displayClock,
  markets as marketsFile,
  match,
  MATCH_END,
  NETWORK,
  oracleAccount,
  PORT,
  publicClient,
  READ_RPCS,
  SHOOTOUT_START,
  track,
  video,
  walletFor,
  WRITE_RPCS,
  type MarketSpec,
} from "./config.js";
import { send, waitBlocksAfter, write } from "./tx.js";
import { Bots } from "./bots.js";
import { batchRead, bigJson, ChainFeed, parseCalls, type WireLog } from "./feed.js";

// Tribün Live server: plays a past match as if it were live and runs the prediction markets the
// "AI analyst" opens at each dangerous moment. The replay clock drives everything: when it
// reaches a market's open time the oracle opens it on chain, at its lock time betting closes,
// and at its resolve time the oracle settles it with what really happened.

const oracle = walletFor(oracleAccount);
const deployer = walletFor(deployerAccount);
const contract = deployment.address;
const playersById = new Map(match.players.map((p) => [p.id, p]));

type Phase = "pending" | "open" | "locked" | "resolved" | "void" | "skipped";
type Live = {
  spec: MarketSpec;
  chainId: bigint;
  phase: Phase;
  busy: boolean;
  openedAt?: number; // real ms
  lockAt?: number; // real ms when betting closes (estimate of the on-chain lock time)
  ms?: number; // oracle confirmation time for the open
};
type AiLine = { t: number; clock: number; kind: "detect" | "lock" | "result" | "event" | "info"; text: string; market?: number };

const state = {
  round: 0,
  status: "pre" as "pre" | "live" | "paused" | "ended",
  clock: 0,
  speed: Number(process.env.SPEED || 1),
  autoSkip: true,
  skipSeq: 0, // bumps on every jump so screens can seek their video
  score: { home: 0, away: 0 },
  pens: { home: 0, away: 0 },
};
let live: Live[] = [];
let ai: AiLine[] = [];
let eventIndex = 0;
const recentEvents: { minute: number; at: number; kind: string; player: number; playerName: string; team: string }[] = [];

const bots = new Bots(Number(process.env.BOTS ?? (NETWORK === "localhost" ? 12 : 0)));

const say = (kind: AiLine["kind"], text: string, market?: number) => {
  ai = [{ t: Date.now(), clock: state.clock, kind, text, market }, ...ai].slice(0, 60);
};

function newRound() {
  // Markets of the previous round that are still running are voided: everyone gets refunded.
  for (const m of live) if (m.phase === "open" || m.phase === "locked") void voidMarket(m);
  state.round = Math.floor(Date.now() / 1000) % 2 ** 31;
  Object.assign(state, { status: "pre", clock: 0, score: { home: 0, away: 0 }, pens: { home: 0, away: 0 } });
  state.skipSeq++;
  live = marketsFile.markets.map((spec) => ({ spec, chainId: (BigInt(state.round) << 32n) | BigInt(spec.id), phase: "pending" as Phase, busy: false }));
  ai = [];
  eventIndex = 0;
  recentEvents.length = 0;
  say("info", "Analist hazır: maçı izliyor, fırsat arıyor.");
}

// ---- Oracle actions ----------------------------------------------------------------------

async function openMarket(m: Live) {
  m.busy = true;
  const windowS = Math.max(2, Math.floor((m.spec.lock - state.clock) / state.speed));
  say("detect", m.spec.analysis, m.spec.id);
  try {
    const r = await write(oracle, { address: contract, abi, functionName: "open", args: [m.chainId, BigInt(windowS), Math.round(m.spec.prior * 10_000)] });
    m.phase = "open";
    m.openedAt = Date.now();
    m.lockAt = Date.now() + windowS * 1000;
    m.ms = r.ms;
    bots.onOpen(m.chainId, m.spec.prior, windowS * 1000);
  } catch (e: any) {
    m.phase = "skipped";
    console.error(`open ${m.spec.id} failed: ${e?.shortMessage || e}`);
  } finally {
    m.busy = false;
  }
}

async function lockMarket(m: Live) {
  m.busy = true;
  try {
    await write(oracle, { address: contract, abi, functionName: "lock", args: [m.chainId] });
  } catch (e: any) {
    // Already past its on-chain lock time is fine: bets are refused either way.
    if (process.env.DEBUG) console.warn(`lock ${m.spec.id}: ${e?.shortMessage || e}`);
  } finally {
    m.phase = "locked";
    m.busy = false;
    say("lock", `Kilitlendi: ${m.spec.question}`, m.spec.id);
  }
}

async function resolveMarket(m: Live) {
  m.busy = true;
  try {
    await write(oracle, { address: contract, abi, functionName: "resolve", args: [m.chainId, m.spec.outcome] });
    m.phase = "resolved";
    if (m.spec.kind === "shootout" && m.spec.outcome) state.pens[m.spec.team]++;
    say("result", `${m.spec.outcome ? "EVET" : "HAYIR"} · ${m.spec.question}`, m.spec.id);
  } catch (e: any) {
    console.error(`resolve ${m.spec.id} failed: ${e?.shortMessage || e}`);
    m.phase = "void";
  } finally {
    m.busy = false;
  }
}

async function voidMarket(m: Live) {
  try {
    await write(oracle, { address: contract, abi, functionName: "voidMarket", args: [m.chainId] });
  } catch {
    /* already settled */
  }
  m.phase = "void";
}

// ---- Replay clock ------------------------------------------------------------------------

/** Forward only: markets already opened on chain cannot be replayed (start a new round instead). */
function jumpTo(t: number) {
  state.clock = Math.max(state.clock, Math.min(MATCH_END, t));
  state.skipSeq++;
}

/** Next market that will open, for the auto-skip and the admin "next" button. */
const nextPending = () => live.find((m) => m.phase === "pending" && m.spec.lock - state.clock >= 3);
const running = () =>
  live.some((m) => m.busy || m.phase === "open" || (m.phase === "locked" && m.spec.resolve - state.clock < 30));
/** Anything still waiting for its result (long "next 10 minutes" markets included). */
const unsettled = () => live.some((m) => m.busy || m.phase === "open" || m.phase === "locked");

function tick(dt: number) {
  if (state.status !== "live") return;
  state.clock += dt * state.speed;

  // Live feel without dead air: when nothing is running and the next moment is far, jump to it.
  if (state.autoSkip && !running()) {
    const next = nextPending();
    if (next && next.spec.open - state.clock > 25) jumpTo(next.spec.open - 6);
  }

  for (const m of live) {
    if (m.busy) continue;
    if (m.phase === "pending" && m.spec.open <= state.clock) {
      if (m.spec.lock - state.clock < 3) m.phase = "skipped";
      else void openMarket(m);
    } else if (m.phase === "open" && m.spec.lock <= state.clock) void lockMarket(m);
    else if ((m.phase === "open" || m.phase === "locked") && m.spec.resolve <= state.clock && m.spec.lock <= state.clock) void resolveMarket(m);
  }

  while (eventIndex < match.events.length && match.events[eventIndex].at <= state.clock) {
    const e = match.events[eventIndex++];
    const p = playersById.get(e.player);
    if (e.kind === "Goal" && p) state.score[p.team]++;
    if (e.kind === "OwnGoal" && p) state.score[p.team === "home" ? "away" : "home"]++;
    if (p && ["Goal", "YellowCard", "RedCard"].includes(e.kind)) {
      recentEvents.unshift({ minute: e.minute, at: e.at, kind: e.kind, player: p.id, playerName: p.name, team: p.team });
      recentEvents.splice(12);
      if (e.kind === "Goal") say("event", `GOL! ${p.name} (${e.minute}')`);
    }
  }

  if (state.clock >= MATCH_END && !unsettled() && !live.some((m) => m.phase === "pending" && m.spec.open <= MATCH_END && m.spec.lock > state.clock)) {
    state.status = "ended";
    state.clock = MATCH_END;
    say("info", match.result ? `Maç bitti: ${match.result}` : "Maç bitti.");
  }
}

// ---- Faucet ------------------------------------------------------------------------------

const funded = new Set<string>();
const FAUCET_AMOUNT = parseEther(process.env.FAUCET_AMOUNT || (NETWORK === "localhost" ? "1" : "0.2"));
const FAUCET_MAX = Number(process.env.FAUCET_MAX || (NETWORK === "localhost" ? 1000 : 60));
let faucetQueue: Promise<unknown> = Promise.resolve();

async function fund(address: Address) {
  const k = address.toLowerCase();
  if (funded.has(k)) throw new Error("Bu cüzdan zaten dolduruldu.");
  if (funded.size >= FAUCET_MAX) throw new Error("Demo musluğu doldu; ekipten MON iste.");
  funded.add(k);
  const job = faucetQueue.then(() => send(deployer, address, FAUCET_AMOUNT));
  faucetQueue = job.catch(() => undefined);
  try {
    const r = await job;
    await waitBlocksAfter(r);
    return { txHash: r.transactionHash, amount: formatEther(FAUCET_AMOUNT) };
  } catch (e) {
    funded.delete(k);
    throw e;
  }
}

// ---- RPC proxy for browser transactions --------------------------------------------------

const RPC_METHODS = new Set([
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getTransactionCount",
  "eth_estimateGas",
  "eth_gasPrice",
  "eth_maxPriorityFeePerGas",
  "eth_feeHistory",
  "eth_call",
  "eth_getBalance",
  "eth_getTransactionReceipt",
  "eth_sendRawTransaction",
  "eth_sendRawTransactionSync",
]);

async function proxyRpc(body: any): Promise<unknown> {
  const calls = Array.isArray(body) ? body : [body];
  if (!calls.length || calls.length > 20 || calls.some((c) => !RPC_METHODS.has(c?.method))) {
    return { jsonrpc: "2.0", id: calls[0]?.id ?? null, error: { code: -32601, message: "method not allowed" } };
  }
  const sending = calls.some((c) => String(c.method).startsWith("eth_sendRaw"));
  const upstreams = sending ? WRITE_RPCS : READ_RPCS;
  let last: unknown;
  for (const url of upstreams) {
    // Primary first, next only on 429/5xx: hopping between RPCs could return a stale nonce.
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
      if (r.status === 429 || r.status >= 500) {
        last = { status: r.status };
        continue;
      }
      return await r.json();
    } catch (e) {
      last = e;
    }
  }
  return { jsonrpc: "2.0", id: calls[0]?.id ?? null, error: { code: -32005, message: `all RPCs busy (${String((last as any)?.status ?? last)})` } };
}

// ---- HTTP + WebSocket --------------------------------------------------------------------

const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "";
const READABLE = new Set(["markets", "payout", "yesStake", "noStake", "claimed", "house", "seed", "maxBet"]);

const sockets = new Set<WebSocket>();
const feed = new ChainFeed((logs: WireLog[], block: bigint) => {
  const msg = JSON.stringify({ type: "logs", logs, block: String(block) });
  for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(msg);
});

/** What browsers may know about a market: never the outcome before it resolves. */
function publicMarket(m: Live) {
  const s = m.spec;
  return {
    id: s.id,
    chainId: m.chainId.toString(),
    kind: s.kind,
    question: s.question,
    analysis: s.analysis,
    prior: s.prior,
    team: s.team,
    player: s.player,
    minute: s.minute,
    xg: s.xg,
    open: s.open,
    lock: s.lock,
    resolve: s.resolve,
    phase: m.phase,
    openedAt: m.openedAt,
    lockAt: m.lockAt,
    ms: m.ms,
    outcome: m.phase === "resolved" ? s.outcome : undefined,
  };
}

function snapshot() {
  const shown = live.filter((m) => m.phase !== "pending" && m.phase !== "skipped");
  const next = nextPending();
  return {
    ...state,
    display: displayClock(Math.min(state.clock, SHOOTOUT_START)),
    shootout: state.clock >= SHOOTOUT_START,
    markets: shown.slice(-40).map(publicMarket),
    nextIn: next ? Math.max(0, next.spec.open - state.clock) : null,
    ai: ai.slice(0, 30),
    events: recentEvents,
    bots: bots.isEnabled(),
    network: NETWORK,
  };
}

function broadcast() {
  const msg = JSON.stringify({ type: "state", state: snapshot() });
  for (const ws of sockets) if (ws.readyState === WebSocket.OPEN) ws.send(msg);
}

function publicConfig() {
  return {
    network: NETWORK,
    chainId: chain.id,
    chainName: chain.name,
    rpcUrl: NETWORK === "localhost" ? "http://127.0.0.1:8545" : process.env.PUBLIC_RPC_URL || "https://testnet-rpc.monad.xyz",
    explorer: NETWORK === "localhost" ? null : "https://testnet.monadscan.com",
    address: contract,
    startBlock: deployment.startBlock,
    // Upcoming goals stay on the server: they would give away the markets.
    match: { ...match, events: [], duration: MATCH_END },
    abi,
    bots: bots.addresses(),
    oracle: oracleAccount.address,
    hasTrack: Boolean(track),
    video,
    shootoutStart: SHOOTOUT_START,
    duration: MATCH_END,
    totalMarkets: marketsFile.markets.length,
    credit: marketsFile.credit,
    adminLocked: Boolean(ADMIN_TOKEN),
  };
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

async function control(action: string, value: unknown) {
  if (action === "start") {
    if (state.status === "ended") newRound();
    state.status = "live";
    say("info", "Maç başladı. Analist canlı.");
  } else if (action === "pause" && state.status === "live") state.status = "paused";
  else if (action === "resume" && state.status === "paused") state.status = "live";
  else if (action === "speed" && Number(value) > 0 && Number(value) <= 16) state.speed = Number(value);
  else if (action === "autoskip") state.autoSkip = Boolean(value);
  else if (action === "next") {
    const next = nextPending();
    if (next) jumpTo(next.spec.open - 4);
  } else if (action === "seek" && Number.isFinite(Number(value))) jumpTo(Number(value));
  else if (action === "new") newRound();
  else if (action === "prepare") {
    newRound();
    bots.setEnabled(true);
    Object.assign(state, { speed: 1, autoSkip: true });
  } else if (action === "bots") bots.setEnabled(Boolean(value));
  else throw Object.assign(new Error(`Bilinmeyen komut: ${action}`), { code: 400 });
}

const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type, x-admin-token");
  if (req.method === "OPTIONS") return res.end();
  const reply = (code: number, body: unknown) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  try {
    const url = (req.url || "/").replace(/^\/api/, "");
    if (req.method === "GET" && url === "/config") return reply(200, publicConfig());
    if (req.method === "GET" && url === "/state") return reply(200, snapshot());
    if (req.method === "GET" && url === "/track") {
      if (!track) return reply(404, { error: "no track" });
      res.writeHead(200, { "content-type": "application/json", "cache-control": "public, max-age=3600" });
      return res.end(track);
    }
    if (req.method === "GET" && (url === "/" || url === "/health")) return reply(200, { ok: true, network: NETWORK, contract });
    if (req.method === "POST" && url === "/rpc") return reply(200, await proxyRpc(await readBody(req)));
    if (req.method === "POST" && url === "/read") {
      const calls = parseCalls(await readBody(req));
      if (calls.some((c) => !READABLE.has(c.functionName))) return reply(400, { error: "not allowed" });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(bigJson(await batchRead(calls)));
    }
    if (req.method === "GET" && url.startsWith("/balance/")) {
      const address = url.slice("/balance/".length);
      if (!isAddress(address)) return reply(400, { error: "Geçersiz adres" });
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(bigJson({ balance: await publicClient.getBalance({ address }), block: feed.latest }));
    }
    if (req.method === "POST" && url === "/fund") {
      const { address } = await readBody(req);
      if (!isAddress(address)) return reply(400, { error: "Geçersiz adres" });
      return reply(200, await fund(address));
    }
    if (req.method === "POST" && url === "/control") {
      if (ADMIN_TOKEN && req.headers["x-admin-token"] !== ADMIN_TOKEN) return reply(401, { error: "Yönetici şifresi yanlış" });
      const { action, value } = await readBody(req);
      await control(String(action), value);
      broadcast();
      return reply(200, snapshot());
    }
    reply(404, { error: "not found" });
  } catch (e: any) {
    reply(e?.code === 400 ? 400 : 500, { error: e?.shortMessage || e?.message || String(e) });
  }
});

const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (ws) => {
  sockets.add(ws);
  ws.send(JSON.stringify({ type: "state", state: snapshot() }));
  ws.send(JSON.stringify({ type: "logs", logs: feed.backlog(), block: String(feed.latest) }));
  ws.on("close", () => sockets.delete(ws));
});

async function main() {
  newRound();
  await feed.start();
  await bots.init();
  const house = (await publicClient.readContract({ address: contract, abi, functionName: "house" })) as bigint;
  const oracleBal = await publicClient.getBalance({ address: oracleAccount.address });
  server.listen(PORT, () => {
    console.log(`Tribün Live on http://localhost:${PORT}  (${NETWORK}, contract ${contract})`);
    console.log(`  ${marketsFile.markets.length} markets · house ${formatEther(house)} MON · oracle ${formatEther(oracleBal)} MON`);
    if (oracleBal < 10n ** 19n) console.log("  note: oracle under 10 MON, its transactions are spaced 1.4 s apart (Monad reserve rule)");
  });
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    tick((now - last) / 1000);
    last = now;
  }, 100);
  setInterval(broadcast, 500);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
