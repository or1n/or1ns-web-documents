# Documents

**A private archive for letters, pay slips and receipts: search inside every document and build a case, on your own PC**

![Node 26](https://img.shields.io/badge/Node_26-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white) ![SQLite FTS5](https://img.shields.io/badge/SQLite_FTS5-003B57?style=flat-square&logo=sqlite&logoColor=white) ![no build step](https://img.shields.io/badge/no_build_step-555555?style=flat-square) [![Apache 2.0](https://img.shields.io/badge/licence-Apache_2.0-blue?style=flat-square)](LICENSE)

[What it does](#what-it-does) · [Features](#features) · [How it is built](#how-it-is-built) · [Run](#run) · [Security](#security) · [Credits](#credits-and-licence)

<img src="docs/screenshots/documents.jpg" width="900" alt="Documents with the made-up example profile">

## What it does

- Keeps letters, decisions, pay slips, statements and receipts in one place, sorted by sender and subject.
- Finds any word inside any document, and shows a short summary and the dates it asks something by.
- Links documents that belong together and collects them into a case you can hand over.
- English and Dutch. It gives general information, not legal or tax advice.

Screenshots use the made-up profile `jane-doe`.

## Features

| Feature | What you get |
| --- | --- |
| **Search** | Full text with snippets; filters by category, type, sender, year, tag and open date. |
| **Sorting** | Category, sender, type and date found by rules, with the reason shown; correct anything by hand. |
| **Summaries and dates** | Sentences picked from the document; objection, payment and reply dates, ticked off when done. |
| **Related documents** | Shared reference numbers, similar text and the same sender, with the reason. |
| **Cases** | A timeline per matter, suggestions, notes, and a ZIP export with contents; a redacted text-only export hides identity, bank and chosen words. |
| **Import** | Preview first, correct, then commit; a second run adds nothing. A backup is made before adding to an existing archive. |
| **Add a file** | PDF, Word or OpenDocument file, picture or text up to 20 MB, such as a receipt. |
| **Backups and log** | Plain copies beside the data, an encrypted download, and a log of views, changes and exports. |

Pictures and scanned PDFs are stored but not read: there is no text recognition.

## How it is built

<img src="docs/diagrams/how-it-works.svg" width="900" alt="How Documents works">

| Layer | How |
| --- | --- |
| **Front end** | Plain ES modules drawn with lit-html; strict Content-Security-Policy; shared library styling |
| **Back end** | Local Personal suite server, plain `node:http`, no packages |
| **Data** | One SQLite file and a file store per profile, outside the repository |
| **Speed** | FTS5 index; paged lists; the related-documents index is built once per change |
| **Safety** | Answers this PC only; writes need the app's own header; files are checked by content and size |
| **Backup** | `VACUUM INTO` copies with an integrity check; scrypt and AES-256-GCM for the encrypted copy |
| **Quality** | `node:test` files on invented data; type check, lint and secret scan before a release |

## Run

Needs **Node 26**, inside the [web apps checkout](https://github.com/or1n/or1ns-web-apps) (it provides `shared/`). Start the Personal suite, then open `http://localhost:<port>/documents/`:

```powershell
node personal/tray/server.mjs
```

Source folders are read from the userdata folder: the pay slip inbox of Finance, and `documents-inbox\<sender>\` for anything else.

Your own senders, categories and exports go in `PersonalSuite\documents\rules.json` under the userdata folder, never in the code. `categories`, `senders` and `folders` replace the default list, `rules` are tried first, `sources` are read first and `labels` name your categories. Restart the suite after a change:

```json
{ "senders": [["Example Club", "example club"]],
  "rules": [{ "correspondent": "Example Club", "category": "other", "subcategory": "other", "why": "from the club" }],
  "sources": [{ "name": "club", "kind": "folder", "path": "club-export", "hint": "Example Club" }] }
```

Source kinds: `folder`, `mailbox` (`index.csv` of messages with attachments), `csv-documents`, `csv-messages` and `json-messages`.

Folders elsewhere on the PC can be added in `PersonalSuite\documents\sources.json` under the userdata folder: `{ "folders": ["D:/papers"] }`. Their folder names decide the category. A scan or old Word file is searchable when `transcripts\<sha256>.txt` next to that list holds its text.

Import from the command line (without `--commit` it only counts):

```powershell
node personal/documents/scripts/import.mjs my-profile --commit
```

Restore a backup into an empty folder (for an encrypted one set `DOCUMENTS_PASSPHRASE`):

```powershell
node personal/documents/scripts/restore.mjs backup.zip restored
```

## Security

Listens on this PC only, and documents, database and backups stay outside the repository. The files are not encrypted on disk, so use disk encryption; report a problem privately through this repository's GitHub security advisories.

## Related

**Personal suite:** [Planner](https://github.com/or1n/or1ns-web-personal-planner) · [Resume Builder](https://github.com/or1n/or1ns-web-personal-resume) · [Invoices](https://github.com/or1n/or1ns-web-personal-invoices) · [Tray](https://github.com/or1n/or1ns-web-personal-tray)

[All repositories](https://github.com/or1n/or1ns-web-apps) · [Shared UI library](https://github.com/or1n/or1ns-web-shared)

## Credits and licence

Code and design by or1n, under the [Apache License 2.0](LICENSE) ([NOTICE](NOTICE)). Third-party material is listed in [CREDITS.md](CREDITS.md) and keeps its own terms.

<!-- shared:begin -->
> [!NOTE]
> **How this is made.** I'm a software developer (or1n). I build and learn in the open and use AI coding assistants, mainly Claude (Anthropic), to draft, review and explain code. I design, test and decide every change myself.
<!-- shared:end -->
