package solutions.camboulive.run

// Hand-written against src/utils/homeWidgetTypes.ts.
object Samples {
    const val RUN_HR = """{"state":"run","tint":"easy","label":"Today","title":"5 km","kind":"Easy run",
        "stats":[{"value":"135-148","caption":"bpm"},{"value":"6:10","caption":"/km"}],
        "phrase":"Keep it light. You should be able to chat.","cta":"Start run","ctaTarget":"start","target":"home",
        "upcoming":[{"day":"Thu","text":"Intervals, 6 km","tint":"intervals"},{"day":"Sun","text":"Long run, 12 km","tint":"long"}],
        "footer":"28 runs left"}"""
    const val RUN_EFFORT = """{"state":"run","tint":"tempo","label":"Today","title":"6 km","kind":"Tempo",
        "stats":[{"value":"You can say a few words"}],"effort":3,"phrase":"Comfortably hard, never all out.",
        "cta":"Start run","ctaTarget":"start","target":"home"}"""
    const val SMALL_ASK = """{"state":"small","tint":"plum","label":"Just 15 minutes","title":"Just 15 minutes. It still counts.",
        "phrase":"You said: I want to keep up with my kids.","cta":"Start run","ctaTarget":"start","target":"start"}"""
    const val COMEBACK = """{"state":"comeback","line":"nothingToCatchUp","tint":"plum","label":"Whenever you like",
        "title":"Nothing to catch up on.","cta":"Change plan","ctaTarget":"changePlan","target":"start"}"""
    const val REST = """{"state":"rest","tint":"rest","label":"Rest day","title":"Rest day. That's training too.",
        "upcoming":[{"day":"Tomorrow","text":"Easy run, 5 km","tint":"easy"},{"day":"Saturday","text":"Long run, 10 km","tint":"long"}],
        "footer":"Week 3","target":"home"}"""
    const val OPEN = """{"state":"open","tint":"long","label":"Still open","amber":true,"title":"10 km",
        "kind":"Long run","stats":[{"value":"From Sunday","caption":"Today works too."}],
        "cta":"Start run","ctaTarget":"start","target":"home",
        "upcoming":[{"day":"Thu","text":"Easy run · 5 km","tint":"easy"},{"day":"Sun","text":"Long run · 12 km","tint":"long"}],
        "footer":"12 runs left"}"""
    const val FRENCH = """{"state":"comeback","line":"fiveOutFiveBack","tint":"plum","label":"Quand tu veux",
        "title":"Cinq minutes aller, cinq minutes retour.","cta":"Changer le programme","ctaTarget":"changePlan","target":"start"}"""

    // Strings the real author produces (src/i18n/locales/*/widget.json).
    const val FRENCH_OPEN = """{"state":"open","tint":"easy","label":"Une sortie à faire","amber":true,"title":"5 km",
        "kind":"Footing","stats":[{"value":"Prévue mercredi. Aujourd'hui, ça marche aussi."}],
        "cta":"Commencer","ctaTarget":"start","target":"home"}"""
    const val FRENCH_KIND = """{"state":"comeback","line":"shoesOn","tint":"plum","label":"Aujourd'hui",
        "title":"Enfile tes chaussures.","kind":"Tu peux faire demi-tour au coin.","cta":"Commencer","ctaTarget":"start","target":"start"}"""

    const val FRENCH_INTERVALS = """{"state":"run","tint":"intervals","label":"Aujourd'hui","title":"6 × 400 m rapides",
        "kind":"Fractionné","stats":[{"value":"Impossible de parler","caption":"36 min"},{"value":"Petit trot","caption":"entre les deux"}],
        "effort":5,"phrase":"Court et vif. Et c'est fini.","cta":"Démarrer","ctaTarget":"start","target":"home"}"""

    // Strings the real author produces for race day (homeWidget.ts raceEntry).
    const val RACE = """{"state":"race","tint":"race","label":"Race day","title":"10 km","kind":"Behobia",
        "stats":[{"value":"Goal 50:00","caption":"5:00 /km"}],"phrase":"Start slower than you want to.",
        "cta":"Start run","ctaTarget":"start","target":"home",
        "upcoming":[{"day":"Tue","text":"Easy run · 4 km","tint":"easy"},{"day":"Thu","text":"Easy run · 5 km","tint":"easy"}],
        "footer":"34 runs in the bank"}"""
    const val RACE_BARE = """{"state":"race","tint":"race","label":"Race day","title":"5 km","kind":"Race",
        "stats":[{"value":"34 runs in the bank"}],"phrase":"Good luck. Enjoy it.","cta":"Start run","ctaTarget":"start",
        "target":"home","footer":"Week 8 of 8"}"""
    const val FRENCH_RACE_BARE = """{"state":"race","tint":"race","label":"Jour de course","title":"5 km","kind":"Course",
        "stats":[{"value":"41 sorties dans les jambes"}],"phrase":"Bonne course. Profites-en.","cta":"Démarrer",
        "ctaTarget":"start","target":"home","footer":"Semaine 8 sur 8"}"""
    const val FRENCH_RACE = """{"state":"race","tint":"race","label":"Jour de course","title":"21.1 km","kind":"Semi de Bordeaux",
        "stats":[{"value":"Objectif 1:55:00","caption":"5:27 /km"}],"phrase":"Pars plus lentement que tu en as envie.",
        "cta":"Démarrer","ctaTarget":"start","target":"home","footer":"41 sorties dans les jambes"}"""

    val ENTRIES = linkedMapOf("run-hr" to RUN_HR, "run-effort" to RUN_EFFORT, "small-ask" to SMALL_ASK,
        "comeback" to COMEBACK, "rest" to REST, "open" to OPEN, "french" to FRENCH,
        "french-open" to FRENCH_OPEN, "french-kind" to FRENCH_KIND, "french-intervals" to FRENCH_INTERVALS,
        "race" to RACE, "race-bare" to RACE_BARE, "french-race" to FRENCH_RACE,
        "french-race-bare" to FRENCH_RACE_BARE)

    fun payload(date: String, entry: String, after: String = COMEBACK) =
        """{"v":1,"days":[${entry.replaceFirst("{", "{\"date\":\"$date\",")}],"afterFrom":"$date","after":[$after]}"""
}
