#!/usr/bin/env python3
"""Writes app-store-screenshots.json: Flowplan's App Store deck (iPhone, iPad,
universal creative asset) in German, English, French and Simplified Chinese.

The editor is the place to change copy and layout; this script only made the
first version (kept for reference, run it again only to start over):

    python3 seed-project.py
"""
import json
from pathlib import Path

LOCALES = ["de", "en", "fr", "zh-Hans"]


def t(de, en, fr, zh):
    return {"de": de, "en": en, "fr": fr, "zh-Hans": zh}


def shot(device, name):
    return f"/screenshots/apple/{device}/{{locale}}/{name}.png"


# Headline copy: one idea each, at most two lines, one *emphasised* word.
COPY = {
    "home": (
        t("OPEN SOURCE · SELBST GEHOSTET", "OPEN SOURCE · SELF-HOSTED", "OPEN SOURCE · AUTO-HÉBERGÉ", "开源 · 自行托管"),
        t("Alles an einem Ort.\nAuf *deinem* Server.", "All in one place.\nOn *your* server.", "Tout en un.\nSur *votre* serveur.", "一切尽在一处，\n数据归*你*所有。"),
    ),
    "tasks": (
        t("MEINE AUFGABEN", "MY TASKS", "MES TÂCHES", "我的任务"),
        t("Alles Fällige.\nAus *jedem* Bereich.", "Everything due.\nFrom *every* project.", "Tout ce qui est dû.\nDe *chaque* projet.", "所有待办，\n来自*每个*项目。"),
    ),
    "together": (
        t("LIVE ZUSAMMEN", "LIVE TOGETHER", "EN DIRECT", "实时协作"),
        t("Zusammen arbeiten.\n*Live.*", "Work together.\n*Live.*", "Travaillez ensemble.\n*En direct.*", "一起工作，\n*实时*同步。"),
    ),
    "glance": (
        t("WIDGETS IN DEINER FARBE", "INBOX", "BOÎTE DE RÉCEPTION", "收件箱"),
        t("Dein Tag,\n*auf einen Blick*.", "Never miss\na *mention*.", "Ne manquez\n*aucune* mention.", "*不再*错过\n任何提及。"),
    ),
    "board": (
        t("DATENBANKEN", "DATABASES", "BASES DE DONNÉES", "数据库"),
        t("Jedes Projekt\n*im Blick*.", "Every project,\n*at a glance*.", "Chaque projet,\n*d’un coup d’œil*.", "每个项目，\n*一目了然*。"),
    ),
    "whiteboard": (
        t("WHITEBOARD", "WHITEBOARD", "TABLEAU BLANC", "白板"),
        t("Platz für\n*große* Ideen.", "Room for\n*big* ideas.", "Place aux\n*grandes* idées.", "给*大*想法\n留出空间。"),
    ),
    "plan": (
        t("JOURNAL", "JOURNAL", "JOURNAL", "日记"),
        t("Dein Journal.\n*Jeden* Tag.", "A journal\nfor *every* day.", "Un journal\npour *chaque* jour.", "*每一天*\n都值得记录。"),
    ),
    "plan-wide": (
        t("ZEITLEISTE", "TIMELINE", "CHRONOLOGIE", "时间线"),
        t("Pläne, die\n*aufgehen*.", "Plans that\n*hold up*.", "Des plannings\n*qui tiennent*.", "计划\n*清清楚楚*。"),
    ),
    "servers": (
        t("PROFILE", "PROFILES", "PROFILS", "账户"),
        t("Eine App.\n*Alle* deine Server.", "One app.\n*All* your servers.", "Une app.\n*Tous* vos serveurs.", "一个应用，\n连接*所有*服务器。"),
    ),
}


def slide(sid, name, layout, screenshot="", **extra):
    label, headline = COPY[name]
    return {"id": sid, "layout": layout, "label": label, "headline": headline, "screenshot": screenshot, **extra}


# Placements in canvas pixels: big devices (68–82 % of the height), framing
# varied across the deck – upright and bleeding off an edge, a tilted one,
# two overlapping, a typographic closer.
IPHONE = dict(cw=1320, ch=2868, aspect=1022 / 2082)
IPAD = dict(cw=2064, ch=2752, aspect=770 / 1000)


def rect(x, y, w, h, **extra):
    return {"x": round(x), "y": round(y), "width": round(w), "height": round(h), **extra}


def placements(device):
    g = IPAD if device == "ipad" else IPHONE
    cw, ch, a = g["cw"], g["ch"], g["aspect"]
    big = cw * (0.82 if device == "ipad" else 0.80)
    side = (cw - big) / 2
    top_cap = rect(cw * 0.06, ch * 0.065, cw * 0.88, ch * 0.17)
    low_cap = rect(cw * 0.06, ch * 0.735, cw * 0.88, ch * 0.2)
    dev_low = rect(side, ch * 0.265, big, big / a)
    dev_top = rect(side, ch * 0.70 - big / a, big, big / a)
    front_w, back_w = cw * 0.70, cw * 0.62
    return {
        "hero": {"caption": top_cap, "device": dev_low},
        "bottom": {"caption": top_cap, "device": rect(side, ch * 0.275, big, big / a)},
        "two": {
            "caption": top_cap,
            "deviceSecondary": rect(cw * 0.02, ch * 0.25, back_w, back_w / a, rotation=-4),
            "device": rect(cw - front_w + cw * 0.04, ch * 0.33, front_w, front_w / a, rotation=3),
        },
        "top": {"caption": low_cap, "device": dev_top},
        "tilt": {"caption": top_cap, "device": rect(side + cw * 0.02, ch * 0.28, big * 0.97, big * 0.97 / a, rotation=-5)},
    }


def art(g):
    # The servers picture (scripts/store-captures.mjs), 1200 × 1006.
    w = g["cw"] * (0.78 if g is IPHONE else 0.62)
    return rect((g["cw"] - w) / 2 + w * 0.04, g["ch"] * 0.36, w, w * 1006 / 1200)


def deck(device):
    wide = device == "ipad"
    p = placements(device)
    # The loupe on the date and reminder chips below "Aufgabe hinzufügen …".
    focus = {"focusX": 0.52, "focusY": 0.235, "zoom": 1.9, "shape": "rounded"} if wide else {"focusX": 0.4, "focusY": 0.435, "zoom": 1.6, "shape": "rounded"}
    g = IPAD if wide else IPHONE
    loupe = rect(g["cw"] * 0.22, g["ch"] * 0.58, g["cw"] * 0.70, g["cw"] * 0.34)
    return [
        slide(f"{device}-01-home", "home", "hero", shot(device, "home"), transforms=p["hero"]),
        slide(f"{device}-02-tasks", "tasks", "device-bottom", shot(device, "tasks"), transforms={**p["bottom"], "callout": loupe}, callout=focus),
        # iPad: one big screen – the comment and both cursors need the room.
        slide(f"{device}-03-together", "together", "hero", shot(device, "together"), transforms=p["hero"])
        if wide
        else slide(f"{device}-03-together", "together", "two-devices", shot(device, "together"), screenshotSecondary=shot(device, "chat"), transforms=p["two"]),
        slide(f"{device}-04-glance", "glance", "device-top", shot(device, "glance"), inverted=True, transforms=p["top"]),
        slide(f"{device}-05-board", "board", "hero", shot(device, "board"), transforms=p["tilt"]),
        slide(f"{device}-06-whiteboard", "whiteboard", "device-bottom", shot(device, "whiteboard"), transforms=p["bottom"]),
        slide(f"{device}-07-plan", "plan-wide" if wide else "plan", "device-top", shot(device, "plan"), transforms=p["top"]),
        slide(
            f"{device}-08-servers", "servers", "no-device", "", inverted=True,
            transforms={"caption": rect(g["cw"] * 0.06, g["ch"] * 0.075, g["cw"] * 0.88, g["ch"] * 0.2)},
            imageElements=[{"id": "servers", "src": "/art/servers.png", "fit": "contain", "transform": art(g)}],
        ),
    ]


project = {
    "schemaVersion": 3,
    "appName": "Flowplan",
    "themeId": "flowplan-paper",
    "fontId": "flowplan",
    "connectedCanvas": True,
    "locales": LOCALES,
    "locale": "de",
    "device": "iphone",
    "orientation": "portrait",
    "appIcon": "/app-icon.png",
    "scene": {
        "backdrop": "gradient",
        "span": True,
        "decoration": "none",
        "shadow": 55,
        "glow": 25,
        "tilt": 0,
        "headlineWeight": 750,
        "headlineScale": 1,
        "headlineCase": "as-typed",
        "captionAlign": "center",
    },
    "slidesByDevice": {
        "iphone": deck("iphone"),
        "ipad": deck("ipad"),
        "creative-universal": [
            {
                "id": "creative-universal-1",
                "layout": "split-landscape",
                "label": t("FLOWPLAN", "FLOWPLAN", "FLOWPLAN", "FLOWPLAN"),
                "headline": t("Dein Arbeitsplatz.\n*Dein* Server.", "Your workspace.\n*Your* server.", "Votre espace.\n*Votre* serveur.", "你的工作区，\n*你的*服务器。"),
                "screenshot": shot("iphone", "home"),
                "typography": {"headlineScale": 1.25, "labelScale": 1.3},
                # Message and phone inside Apple's art safe area (x 1921–3323,
                # y 660–1622). No server cards here: creative assets may show
                # no URLs.
                "transforms": {
                    "caption": rect(1960, 760, 880, 760),
                    "device": rect(2860, 660, 462, 941),
                },
            }
        ],
    },
}

Path(__file__).with_name("app-store-screenshots.json").write_text(json.dumps(project, ensure_ascii=False, indent=2) + "\n")
