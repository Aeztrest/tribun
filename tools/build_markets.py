#!/usr/bin/env python3
"""Opportunity engine: turn a StatsBomb match into live prediction markets.

    python3 tools/build_markets.py 3869685 wc2022-final [events.json]

For every dangerous moment (an attack reaching the box, a corner, a free kick near goal, a
penalty, each shoot-out kick) and every 10 minutes of play, it writes one yes/no market:
when it opens, when betting locks (always before the moment is decided on screen), when it
resolves, what really happened, a prior probability from this match's own base rates or
StatsBomb xG, and a short analyst line. Output: shared/markets/<name>.json.

The replay shows these as if an AI spotted them live; they are precomputed from the data.
"""
import json, os, sys, urllib.request, math

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
from import_statsbomb import NAME_FIX, TEAM_STYLE, secs  # noqa: E402

BASE = "https://raw.githubusercontent.com/statsbomb/open-data/master/data"
MIN_GAP = 12        # seconds between two market openings of the same kind
MIN_WINDOW = 4      # shortest betting window worth showing
SAFETY = 1.5        # betting locks at least this long before the deciding moment
MAX_WINDOW = {"penalty": 45, "shootout": 40, "corner": 25, "freekick": 25}


def load(kind, match_id, folder=None):
    if folder:
        return json.load(open(os.path.join(folder, f"{kind}.json")))
    with urllib.request.urlopen(f"{BASE}/{kind}/{match_id}.json", timeout=120) as r:
        return json.load(r)


def main(match_id, name, folder=None):
    ev = load("events", match_id, folder)
    lineups = load("lineups", match_id, folder)
    nick = {p["player_id"]: NAME_FIX.get(p["player_nickname"] or p["player_name"], p["player_nickname"] or p["player_name"]) for t in lineups for p in t["lineup"]}
    match = json.load(open(os.path.join(ROOT, f"shared/matches/{name}.json")))
    names = {f"{p['team']}:{p['name']}": p["id"] for p in match["players"]}
    home_sb = next(e["team"]["name"] for e in ev if e["type"]["name"] == "Starting XI")
    side = lambda team: "home" if team == home_sb else "away"
    style = lambda team: match[side(team)]

    # Timeline: periods back to back (same as the importer), shoot-out appended after period 4.
    plen = {}
    for e in ev:
        plen[e["period"]] = max(plen.get(e["period"], 0), secs(e["timestamp"]))
    starts, t = {}, 0.0
    for p in sorted(plen):
        starts[p] = t
        t += plen[p] + (30 if p == 4 else 0)  # a short pause before the shoot-out
    T = lambda e: round(starts[e["period"]] + secs(e["timestamp"]), 1)
    end_T = round(t)

    by_name = {p["name"]: p["id"] for p in match["players"]}

    def short_name(e):
        return nick.get(e.get("player", {}).get("id"), e.get("player", {}).get("name", ""))

    def pid_of(e):
        return by_name.get(short_name(e))

    by_poss = {}
    for e in ev:
        by_poss.setdefault((e["period"], e["possession"]), []).append(e)
    shots = [e for e in ev if e["type"]["name"] == "Shot"]
    markets = []
    last_open = {}

    def add(kind, open_t, lock_t, resolve_t, outcome, prior, question, analysis, team, player=None, extra=None, minute=None):
        open_t = max(open_t, lock_t - MAX_WINDOW.get(kind, 1e9))
        if lock_t - open_t < MIN_WINDOW:
            return False
        if open_t - last_open.get(kind, -1e9) < MIN_GAP:
            return False
        last_open[kind] = open_t
        markets.append({
            "kind": kind, "open": round(open_t, 1), "lock": round(lock_t, 1), "resolve": round(resolve_t, 1),
            "outcome": bool(outcome), "prior": round(min(0.95, max(0.05, prior)), 2),
            "question": question, "analysis": analysis, "team": side(team), "player": player, "minute": minute, **(extra or {}),
        })
        return True

    # Running tallies so the analyst line can cite the match so far.
    def tally(upto, team):
        s = [x for x in shots if T(x) < upto and x["team"]["name"] == team and x["period"] <= 4]
        return len(s), sum(x["shot"]["statsbomb_xg"] for x in s)

    # 1) Attack reaches the danger zone: "will this attack end in a shot?"
    entries = []
    for (period, _), evs in by_poss.items():
        if period > 4:
            continue
        team = evs[0]["possession_team"]["name"]
        if evs[0]["play_pattern"]["name"] in ("From Corner", "From Free Kick", "From Kick Off"):
            continue
        entry = None
        for e in evs:
            if e["team"]["name"] != team or "location" not in e or e["type"]["name"] in ("Pressure",):
                continue
            x, y = e["location"][:2]
            if x >= 90 and 12 <= y <= 68:
                entry = e
                break
        if not entry:
            continue
        shot = next((s for s in evs if s["type"]["name"] == "Shot" and s["team"]["name"] == team and T(s) >= T(entry)), None)
        last = max(T(e) for e in evs)
        entries.append((entry, shot, last, team))
    base = sum(1 for _, s, _, _ in entries if s) / max(1, len(entries))
    for entry, shot, last, team in sorted(entries, key=lambda x: T(x[0])):
        t0 = T(entry) + 0.5
        decide = T(shot) if shot else min(last, t0 + 9)
        lock = min(t0 + 8, decide - SAFETY)
        x, y = entry["location"][:2]
        in_box = x >= 102 and 18 <= y <= 62
        prior = base * (1.35 if in_box else 0.85)
        n, xg = tally(T(entry), team)
        st = style(team)
        who_ = short_name(entry)
        add("attack", t0, lock, (T(shot) + 1) if shot else last + 1, bool(shot), prior,
            f"{st['name']} atağı şutla bitecek mi?",
            f"{who_} {'ceza sahasında' if in_box else 'ceza sahası önünde'} topla. {st['short']} bu maçta {n} şut, {xg:.1f} xG üretti; bu bölgeye gelen atakların %{round(base*100)}'i şutla bitti.",
            team, pid_of(entry), minute=entry["minute"] + 1)

    # 2) Corners: "shot within 10 s of the corner?"
    for c in (e for e in ev if e.get("pass", {}).get("type", {}).get("name") == "Corner" and e["period"] <= 4):
        team = c["team"]["name"]
        prev = [e for e in ev if e["period"] == c["period"] and e["index"] < c["index"]][-1]
        t_c = T(c)
        open_t = max(T(prev) + 2, t_c - 25)
        sh = next((s for s in shots if s["team"]["name"] == team and t_c <= T(s) <= t_c + 10), None)
        st = style(team)
        add("corner", open_t, t_c - SAFETY, t_c + 11, bool(sh), 0.3,
            f"{st['name']} kornerinden 10 sn içinde şut çıkar mı?",
            f"{short_name(c)} kornere gidiyor. Duran toplarda hava hakimiyeti belirleyici; korner sonrası şut oranı tipik olarak %30 civarı.",
            team, pid_of(c), minute=c["minute"] + 1)

    # 3) Free kicks in the attacking third: "shot within 10 s?"
    for f in (e for e in ev if e.get("pass", {}).get("type", {}).get("name") == "Free Kick" and e["period"] <= 4 and 84 <= e["location"][0] <= 108):
        team = f["team"]["name"]
        foul = next((e for e in reversed(ev[: f["index"] - 1]) if e["type"]["name"] == "Foul Won" and e["team"]["name"] == team), None)
        t_f = T(f)
        open_t = max(T(foul) + 2 if foul else t_f - 20, t_f - 30)
        sh = next((s for s in shots if s["team"]["name"] == team and t_f <= T(s) <= t_f + 10), None)
        st = style(team)
        add("freekick", open_t, t_f - SAFETY, t_f + 11, bool(sh), 0.35,
            f"{st['name']} serbest vuruşundan 10 sn içinde şut çıkar mı?",
            f"Kaleye {round((120 - f['location'][0]) * 0.914)} metre kala faul. {short_name(f)} topun başında.",
            team, pid_of(f), minute=f["minute"] + 1)

    # 4) Penalties in play and every shoot-out kick: "will he score?"
    for s in (x for x in shots if x["shot"]["type"]["name"] == "Penalty"):
        team = s["team"]["name"]
        t_s = T(s)
        if s["period"] <= 4:
            awarded = next((e for e in reversed(ev[: s["index"] - 1]) if e["type"]["name"] == "Foul Committed" and e.get("foul_committed", {}).get("penalty")), None)
            open_t = T(awarded) + 3 if awarded else t_s - 60
        else:
            prev = [x for x in shots if x["period"] == 5 and T(x) < t_s]
            open_t = (T(prev[-1]) + 3) if prev else t_s - 40
        kind = "penalty" if s["period"] <= 4 else "shootout"
        st = style(team)
        taker = short_name(s)
        add(kind, open_t, t_s - SAFETY, t_s + 2, s["shot"]["outcome"]["name"] == "Goal", s["shot"]["statsbomb_xg"],
            f"{taker} penaltıyı gole çevirecek mi?",
            f"Penaltılarda gol beklentisi {s['shot']['statsbomb_xg']:.2f} xG. {'Seri vuruşlarında baskı her vuruşta artar.' if kind == 'shootout' else st['name'] + ' için büyük an.'}",
            team, pid_of(s), {"xg": round(s["shot"]["statsbomb_xg"], 2)}, minute=s["minute"] + 1 if s["period"] <= 4 else None)

    # 5) Every 10 minutes of play: "goal in the next 10 minutes?"
    goals = [T(s) for s in shots if s["shot"]["outcome"]["name"] == "Goal" and s["period"] <= 4]
    play_end = starts[5] - 30 if 5 in starts else end_T
    total_goals = len(goals)
    rate = 2.7 / 90  # tournament-like prior, goals per minute
    for m0 in range(0, int(play_end // 60) - 5, 10):
        t0 = m0 * 60 + 5
        t1 = min(play_end, t0 + 600)
        hit = any(t0 + 45 <= g <= t1 for g in goals)
        p = 1 - math.exp(-rate * (t1 - t0 - 45) / 60)
        add("window", t0, t0 + 45, t1, hit, p,
            "Önümüzdeki 10 dakikada gol olur mu?",
            f"Turnuva ortalamasına göre 10 dakikada gol olasılığı ~%{round(p*100)}. Tempo ve şut sayısı canlı izleniyor.",
            home_sb, None, minute=None)

    markets.sort(key=lambda m: m["open"])
    for i, m in enumerate(markets):
        m["id"] = i + 1
    out = {"match": name, "credit": "Veri: StatsBomb Open Data", "duration": end_T, "shootoutStart": round(starts.get(5, end_T)), "markets": markets}
    with open(os.path.join(ROOT, f"shared/markets/{name}.json"), "w") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)

    from collections import Counter
    k = Counter(m["kind"] for m in markets)
    yes = Counter(m["kind"] for m in markets if m["outcome"])
    print(f"{len(markets)} markets over {end_T}s:", {x: f"{yes[x]}/{k[x]} yes" for x in k})
    win = [m["lock"] - m["open"] for m in markets]
    print(f"betting window s: min {min(win):.1f} median {sorted(win)[len(win)//2]:.1f} max {max(win):.1f}")
    brier = sum((m["prior"] - m["outcome"]) ** 2 for m in markets) / len(markets)
    print(f"prior Brier score {brier:.3f} (0.25 = coin flip)")


if __name__ == "__main__":
    main(*sys.argv[1:4])
