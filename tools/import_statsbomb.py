#!/usr/bin/env python3
"""Turn a StatsBomb Open Data match into a Tribün replay.

    python3 tools/import_statsbomb.py 3869685 wc2022-final 43 106   # match, name, competition, season

Writes shared/matches/<name>.json (players, dividend events, periods) for the server and
shared/tracks/<name>.json (ball and player positions over time) for the live pitch.
Data: StatsBomb Open Data, https://github.com/statsbomb/open-data (credit StatsBomb when shown).
"""
import json
import os
import sys
import urllib.request

BASE = "https://raw.githubusercontent.com/statsbomb/open-data/master/data"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Tribün view: the home side always attacks to the right on a 105 x 68 pitch.
PW, PH = 105.0, 68.0
PERIOD_BASE_MIN = {1: 0, 2: 45, 3: 90, 4: 105}

# Display details StatsBomb does not carry.
TEAM_STYLE = {
    "Argentina": {"name": "Arjantin", "short": "ARG", "color": "#5fa8e8"},
    "France": {"name": "Fransa", "short": "FRA", "color": "#2546b8"},
}
NAME_FIX = {"Randal Kolo": "Kolo Muani", "Dayotchanculle Upamecano": "Dayot Upamecano", "Enzo Fernandez": "Enzo Fernández"}
# First position on the sheet is not always the player's real role (late tactical subs).
POS_FIX = {"Paulo Dybala": "FW", "Germán Pezzella": "DF"}

# Formation slot for each StatsBomb position, in the attacking-right frame (105 x 68, y down = right side).
SLOT = {
    "Goalkeeper": (5, 34),
    "Right Back": (24, 60), "Right Center Back": (18, 45), "Center Back": (17, 34), "Left Center Back": (18, 23), "Left Back": (24, 8),
    "Right Wing Back": (34, 62), "Left Wing Back": (34, 6),
    "Right Defensive Midfield": (35, 42), "Center Defensive Midfield": (33, 34), "Left Defensive Midfield": (35, 26),
    "Right Midfield": (50, 58), "Right Center Midfield": (45, 44), "Center Midfield": (45, 34), "Left Center Midfield": (45, 24), "Left Midfield": (50, 10),
    "Right Attacking Midfield": (58, 46), "Center Attacking Midfield": (58, 34), "Left Attacking Midfield": (58, 22),
    "Right Wing": (66, 58), "Left Wing": (66, 10),
    "Right Center Forward": (70, 42), "Striker": (72, 34), "Center Forward": (72, 34), "Left Center Forward": (70, 26), "Secondary Striker": (64, 34),
}


def pos_group(name):
    if name == "Goalkeeper":
        return "GK"
    if "Back" in name:
        return "DF"
    if "Forward" in name or "Striker" in name or "Wing" == name.split()[-1]:
        return "FW"
    return "MF"


def get(path):
    with urllib.request.urlopen(f"{BASE}/{path}", timeout=120) as r:
        return json.load(r)


def secs(ts):
    h, m, s = ts.split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def main(match_id, name, comp, season):
    events = get(f"events/{match_id}.json")
    lineups = get(f"lineups/{match_id}.json")
    meta = next(m for m in get(f"matches/{comp}/{season}.json") if m["match_id"] == int(match_id))
    home_name = meta["home_team"]["home_team_name"]
    away_name = meta["away_team"]["away_team_name"]

    # Timeline: periods 1-4 back to back, no breaks; T is seconds from kick-off on that timeline.
    period_len = {}
    for e in events:
        if e["period"] <= 4:
            period_len[e["period"]] = max(period_len.get(e["period"], 0), secs(e["timestamp"]))
    starts, t = {}, 0.0
    for p in sorted(period_len):
        starts[p] = t
        t += period_len[p]
    duration = round(t)

    def T(e):
        return starts[e["period"]] + secs(e["timestamp"])

    def mark_to_T(mark, period):
        mm, ss = mark.split(":")
        return starts[period] + int(mm) * 60 + int(ss) - PERIOD_BASE_MIN[period] * 60

    def side(team):
        return "home" if team == home_name else "away"

    def absolute(loc, team):
        x, y = loc[0] * PW / 120, loc[1] * PH / 80
        if side(team) == "away":
            x, y = PW - x, PH - y
        return round(x, 1), round(y, 1)

    # Players who took the field, starters first.
    players, sb_to_id, slots = [], {}, {}
    next_id = 101
    for team_name in (home_name, away_name):
        team = next(t for t in lineups if t["team_name"] == team_name)
        played = [p for p in team["lineup"] if any(x.get("from_period", 1) <= 4 for x in p["positions"])]
        played.sort(key=lambda p: (p["positions"][0]["start_reason"] != "Starting XI", list(SLOT).index(p["positions"][0]["position"]) if p["positions"][0]["position"] in SLOT else 99))
        for p in played:
            pid = next_id
            next_id += 1
            sb_to_id[p["player_id"]] = pid
            nick = p["player_nickname"] or p["player_name"]
            players.append({
                "id": pid,
                "team": side(team_name),
                "name": NAME_FIX.get(nick, nick),
                "pos": POS_FIX.get(nick, pos_group(p["positions"][0]["position"])),
                "number": p["jersey_number"],
            })
            spans = []
            for x in p["positions"]:
                if x.get("from_period", 1) > 4:
                    continue
                a = mark_to_T(x["from"], x.get("from_period", 1))
                b = duration if not x.get("to") or x.get("to_period", 4) > 4 else mark_to_T(x["to"], x["to_period"])
                sx, sy = SLOT.get(x["position"], (45, 34))
                if side(team_name) == "away":
                    sx, sy = PW - sx, PH - sy
                spans.append([round(a), round(b), sx, sy])
            slots[pid] = spans

    # Dividend events (play periods only; the shootout is shown as the result).
    out = []
    for e in events:
        if e["period"] > 4 or "player" not in e or e["player"]["id"] not in sb_to_id:
            continue
        pid, typ, kind = sb_to_id[e["player"]["id"]], e["type"]["name"], None
        if typ == "Shot" and e["shot"]["outcome"]["name"] == "Goal":
            kind = "Goal"
        elif typ == "Pass" and e["pass"].get("goal_assist"):
            kind = "Assist"
        elif typ == "Goal Keeper" and e["goalkeeper"]["type"]["name"] in ("Shot Saved", "Penalty Saved", "Shot Saved To Post", "Shot Saved Off T"):
            kind = "Save"
        elif typ in ("Foul Committed", "Bad Behaviour"):
            card = (e.get("foul_committed") or e.get("bad_behaviour") or {}).get("card", {}).get("name")
            kind = {"Yellow Card": "YellowCard", "Second Yellow": "RedCard", "Red Card": "RedCard"}.get(card)
        if kind:
            out.append({"at": round(T(e)), "minute": e["minute"] + 1, "kind": kind, "player": pid})
    out.sort(key=lambda x: x["at"])

    # Shootout result for the final whistle.
    shoot = {"home": 0, "away": 0}
    for e in events:
        if e["period"] == 5 and e["type"]["name"] == "Shot" and e["shot"]["outcome"]["name"] == "Goal":
            shoot[side(e["team"]["name"])] += 1
    hs, as_ = TEAM_STYLE[home_name], TEAM_STYLE[away_name]
    result = None
    if shoot["home"] or shoot["away"]:
        win = hs["name"] if shoot["home"] > shoot["away"] else as_["name"]
        result = f"{win} penaltılarda {max(shoot.values())}-{min(shoot.values())} kazandı"

    match = {
        "matchId": 1,
        "title": f"{meta['competition']['competition_name'].replace('FIFA World Cup', 'Dünya Kupası')} {meta['season']['season_name']} Finali",
        "note": "Gerçek maçın olay verisi tekrar oynatılır. Testnet demosu; oyuncular ve kulüplerle bir bağı yoktur.",
        "credit": "Veri: StatsBomb Open Data",
        "date": meta["match_date"],
        "home": hs,
        "away": as_,
        "duration": duration,
        "periods": [{"start": round(starts[p]), "minute": PERIOD_BASE_MIN[p]} for p in sorted(starts)],
        "result": result,
        "players": players,
        "events": out,
    }

    # Positions over time.
    skip = {"Starting XI", "Half Start", "Half End", "Substitution", "Tactical Shift", "Injury Stoppage", "Player On", "Player Off"}
    ball, men = [], {}
    for e in events:
        if e["period"] > 4 or e["type"]["name"] in skip or "location" not in e:
            continue
        t0 = round(T(e), 1)
        team = e["team"]["name"]
        pid = sb_to_id.get(e.get("player", {}).get("id"), 0)
        x, y = absolute(e["location"], team)
        if pid:
            men.setdefault(pid, []).append([t0, x, y])
        if e["type"]["name"] == "Pressure":
            continue  # where the presser is, not the ball
        ball.append([t0, x, y, pid])
        end = None
        for k in ("pass", "carry", "shot"):
            if k in e and "end_location" in e[k]:
                end = e[k]["end_location"]
        if end:
            t1 = round(t0 + max(0.3, e.get("duration") or 0.5), 1)
            ex, ey = absolute(end[:2], team)
            ball.append([t1, ex, ey, pid if "carry" in e else 0])
            if "carry" in e and pid:
                men[pid].append([t1, ex, ey])
    ball.sort(key=lambda b: b[0])
    for v in men.values():
        v.sort(key=lambda m: m[0])
    track = {"ball": ball, "men": men, "slots": slots}

    os.makedirs(os.path.join(ROOT, "shared/matches"), exist_ok=True)
    os.makedirs(os.path.join(ROOT, "shared/tracks"), exist_ok=True)
    with open(os.path.join(ROOT, f"shared/matches/{name}.json"), "w") as f:
        json.dump(match, f, ensure_ascii=False, indent=1)
    with open(os.path.join(ROOT, f"shared/tracks/{name}.json"), "w") as f:
        json.dump(track, f, separators=(",", ":"))
    print(f"{match['title']}: {len(players)} players, {len(out)} events, {duration}s, {len(ball)} ball points; {result}")


if __name__ == "__main__":
    main(*sys.argv[1:5])
