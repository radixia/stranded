# Avvio di Stranded

La configurazione inclusa verifica il codice di Stranded. Per usare un altro progetto, adatta i controlli come indicato sotto. Il documento originale [HARNESS.md](HARNESS.md) rimane come riferimento storico.

## Preparazione

Servono Git con identità configurata, Node.js 22.21 o successivo, npm e un ambiente con `sandbox-exec` su macOS o `bwrap` su Linux con namespace abilitati. Il repository di destinazione deve avere almeno un commit, il branch principale attivo e nessuna modifica locale.

Dalla root di Stranded esegui

```sh
npm run harness:setup
npm run typecheck
npm test
npm run harness -- --check
```

Il controllo `--check` verifica la configurazione e l'avvio della sandbox. Non contatta i provider e non verifica il login. Copia `.harness/.env.example` in `.harness/.env` solo se il file non esiste già. Imposta le chiavi necessarie oppure esportale nell'ambiente. Non versionare il file con le credenziali.

## Profili

| Profilo | Architettura | Backend | UI | QA |
| --- | --- | --- | --- | --- |
| `hybrid_default` | Claude in Herdr | Claude CLI | Codex CLI | Strands con Anthropic |
| `pure_strands` | Strands con Anthropic | Strands con Anthropic | Strands con OpenAI | Strands con Anthropic |
| `fast` | Claude in Herdr | Strands con Anthropic | Codex CLI | Antigravity CLI |

Per `pure_strands` imposta `ANTHROPIC_API_KEY` e `OPENAI_API_KEY`. I profili misti richiedono anche i rispettivi eseguibili e accessi. Controlla che l'account abbia accesso ai modelli indicati in [harness.yaml](.harness/harness.yaml). Ogni esecuzione reale può generare costi.

Le CLI usano una home temporanea. Per Claude configura `CLAUDE_WORK_DIR` e `CLAUDE_PERS_DIR`. Il controller copia solo i file di accesso supportati e passa la chiave del provider se presente. Per Codex legge `auth.json` da `CODEX_HOME` o da `~/.codex`. I login che dipendono dal portachiavi o da file diversi potrebbero richiedere una chiave API. Per Antigravity puoi esportare `GEMINI_API_KEY`. Le impostazioni utente non vengono sovrascritte.

## Esecuzione

Per i ruoli interattivi avvia Herdr 0.9.5 in un altro terminale con `./.harness/start-herdr.sh`. La sessione predefinita è `product-harness`. Se cambi `HARNESS_SESSION`, usa lo stesso valore per entrambi i terminali. La pipeline crea un workspace per ogni invocazione interattiva e usa l'ID del pannello restituito da Herdr. Per architettura e QA salva la risposta nel file temporaneo indicato e chiudi la CLI. In modalità piano potrebbe essere necessario approvare l'uscita dal piano. L'approvazione della specifica avviene nel terminale della pipeline.

Scegli un comando fra i seguenti

```sh
npm run harness -- "Aggiungi un riepilogo dei tempi dei gate"
npm run harness -- --profile pure_strands "Aggiungi un riepilogo dei tempi dei gate"
npm run harness -- --arch-runner headless --ui-cli strands --ui-model gpt-5.4 "Aggiungi metriche"
```

Per impostazione predefinita la pipeline crea solo un branch locale verificato. Per aggiornare anche il branch principale passa `--merge` prima del requisito. Il controller accetta solo un fast-forward allo stesso commit verificato da QA. Nessun push viene effettuato. I worktree temporanei vengono rimossi anche dopo errori gestiti.

## Altri repository e strumenti

Copia `.harness/harness.yaml` in un file esterno al progetto di destinazione. Adatta `mainBranch`, `setup` e le liste `gates.backend.commands`, `gates.ui.commands` e `gates.verifier.commands`. Ogni comando è un array di argomenti, per esempio `[npm, run, build:ui]`. Includi i controlli end-to-end del prodotto nel gate QA. Usa `setup: []` quando non serve installare dipendenze. I file generati dai controlli devono essere ignorati da Git.

```sh
npm run harness -- --repo /percorso/prodotto --config /percorso/prodotto.yaml --profile pure_strands "Descrizione della modifica"
```

Usa i prefissi `--arch-`, `--backend-`, `--ui-`, `--qa-` con `runner`, `cli`, `model` o `provider` per modificare un ruolo. Quando cambi provider scegli anche un modello compatibile. Le opzioni `--runner` e `--profile` agiscono sull'intera pipeline.

Gli agenti nativi usano [tools/fs.sh](.harness/tools/fs.sh) per elencare, leggere e scrivere file. Con `--custom-harness` puoi aggiungere un eseguibile fidato come `pi` che accetti argomenti non interattivi. I percorsi relativi degli strumenti partono da `.harness/`. La QA predefinita esegue i controlli configurati e una revisione del codice. Per verifiche visive configura test browser o uno strumento dedicato.

## Limiti dell'isolamento

La sandbox limita le scritture dei processi al checkout assegnato e a spazio temporaneo privato. Architetto e revisore hanno accesso in sola lettura al checkout. Solo il controller gestisce i commit. La sandbox non garantisce riservatezza dei file leggibili dall'utente e consente la rete. Usa repository, CLI e comandi di verifica fidati. Per input ostili usa un ambiente separato senza segreti.
