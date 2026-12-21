# Team Files: rules and guidelines

Sales → **Team Files** (nav `team_files`, `src/features/teamFiles/`): the team's shared folders of files and links.
It is **one page with no tabs**, so this file is organised by **screen and flow**: the page (folder tree, Pinned,
Recent, search, list, details panel), **Nation Wide and location folders**, **permissions**, **upload / add link /
add folder**, **rename · move · replace · pin · delete**, the **file viewer**, and **a phone**. Code: page
`TeamFilesPage.tsx` over `useTeamFilesData` (reads, URL, writes) and `useTeamFileUploads`; rules
`src/utils/teamFiles.ts`, `teamFilesScope.ts`, `teamFilesAccess.ts` (all tested); server `src/routes/teamFiles.ts`
at `/api/team-files`; data `src/db/teamFiles/`; built-in folders `src/services/teamFileRoots.ts`.

**How to use this file.** Before adding, changing or removing anything on Team Files, read "Rules that never
change", the heading of the screen or flow you are touching, then check the change against each "never / always /
only" line. If the diff makes a line false, fix the line in the same commit.

**Source of truth.** This file is the by-flow reading of the Team Files paragraphs of `CLAUDE.md` (inside
"Resources and Team Files") plus the three rules files and the route's own comments. `CLAUDE.md` has the dates and
owner quotes; if the two disagree, `CLAUDE.md` wins and this file is fixed. Design canvases at the end.

Standing rules that apply here too: push to `main` only when told; **migration `0043` (`team_files.scope`) is
applied on Render with `npm run pg:migrate -- --apply` before a push** — the deploy does not, and every Team Files
read fails without it — and the Lambdas are deployed after server changes; ≥ 90 % coverage per pushed source file;
**nothing here has been opened in a real browser or with real logins** (check desktop, tablet, phone, light and
dark, a View-only login, a Seattle login, drag-and-drop, a 150 MB upload and a real multi-page PDF on an iPhone):
say so in every answer about it.

---

## Rules that never change

- **Every read and write goes through `src/db/teamFiles/`** (MongoDB or Postgres chosen by `DB_SMALL`), **never the
  Mongoose model**. The data is on Postgres and the first draft of the router wrote to the stale Mongo copy. Tests
  run the whole job through the real routes on **both databases and compare every answer and stored row**
  (`src/db/teamFiles/*.parity.test.ts`); keep them passing.
- **Three switches, checked on the server** (`teamFilesAccess.ts`): **View** (`view_team_files`: open, search,
  preview, download, copy a link), **Manage** (`manage_team_files`: upload, add folders, rename, move, replace, pin,
  delete, in every folder) and **Manage own location** (`manage_local_team_files`). Both Manage switches **need
  View**: View off takes both Manage switches with it, either Manage on turns View on
  (`withTeamFilesViewRule`). Never hand-type a permission string.
- **Place is a property of a top-level folder only** (`team_files.scope`: `''` general, `nationwide`,
  `location:<name>`); everything inside inherits it (`teamFilesScope.ts`, shared by the server and the page).
  Never store a place on a file or a sub-folder.
- **Read**: Nation Wide, general folders and **your own location(s)** (an all-locations login reads every one).
  **Another location's folder is absent**, not greyed out — from the tree, the list, search, Pinned, Recent and by
  id (**404**, never 403). A new read path must apply `readableFolderIds`.
- **Change**: **Manage** = every folder, Nation Wide included. **Manage own location** = the folders of the
  locations you are assigned to (an all-locations login: every location's, **never Nation Wide**). Every write
  checks `canWriteIn` on the folder it lands in **and**, for a move, the folder it leaves.
- **Built-in folders (Nation Wide and one per location) can't be renamed, moved or deleted by anyone** (400, "built
  in"). Hidden locations (`HIDDEN_LOCATIONS`, e.g. Demo) get none.
- **One file size, one set of words**: a file over **200 MB** (`MAX_UPLOAD_BYTES`) is refused before it is sent
  ("That file is over 200 MB. Share it as a link instead."); `checkUpload`, `checkItemName` (≤ 200 characters),
  `checkFolderName` (≤ 120) and `isWebLink` (http / https with a host — never `javascript:` or `data:`) give the
  same message on the page and from the server.
- **Delete asks first, with the server's count** (`GET /:id/delete-summary`, `deleteSummary`): "Delete the empty
  folder…" / "Delete … and the 3 folders and 12 files inside it, for everyone? It can't be undone." Nothing is
  deleted by a single click.
- **A pin is not a change**: pinning leaves Modified and Recent as they were. **Only files and links can be pinned**
  (a folder: 400). Pinned is **one list for the whole team**, newest pin first, at most 200.
- **A file's own address is not hidden.** Listings are hidden by place, but a stored file's URL someone already has
  still opens. Don't claim a location folder is secret.

---

## The page

- **Folder tree** with counts (`buildTree`: `files` in the folder, `totalFiles` below it) at the left; **All files**
  at the top holds the built-in roots in order (`orderRoots`): Nation Wide, then **your own location first**, then
  the rest A–Z.
- **Pinned** and **Recent** (25) are lists of files; **search** looks across every folder you can read (at most 100
  results; `searchTerm` tidies spaces and caps at 100 characters; `searchPattern` escapes regular-expression
  characters — never build a pattern from raw text).
- **List**: a table on desktop, cards on a phone; sorted by Modified (newest) or Name (`sortItems`). A row opens
  its details panel; a folder opens the folder.
- **Details panel** (`PreviewPanel`): the file's kind, size, who and when, and a preview — **a PDF's first page is
  drawn in the panel**, a picture is shown. Actions in the panel and the row menu follow the viewer's switches.
- **The URL carries the state**: `?folder=<id>&file=<id>`. **Copy link** copies that. A link to a folder or file the
  viewer can't read opens as if it doesn't exist.
- **Drag and drop** (`dnd.ts`): drag files in to upload to the open folder; drag a row onto a folder in the tree or
  list to move it (`canMoveInto`: never into itself or its own descendants, never to where it already is, and only
  where `canWriteIn`).
- **Live updates**: a change emits a socket event so other open pages refresh. A write that fails shows its message
  and changes nothing on screen.

---

## Add: upload, link, folder

- **Upload** (file or link) and **New folder** are offered only to a login that can change at least something
  (`canChangeAnything`). They go to the open folder if it is the person's to change, else to the first folder that is
  (their own location's: `writableFolders`). The server checks again.
- **Upload queue** (`useTeamFileUploads`, `UploadQueue`): **one file at a time**, with progress and a **retry** on
  failure; several dropped files queue. A file over 200 MB never starts.
- **Every uploaded file goes to the file store** (S3 behind CloudFront, `storeRaw` in `server.ts` → `getFileStore().put`),
  images and PDFs alike, and the record keeps the full address. Never a relative `/uploads/…` path: that was the server's
  disk, wiped by every Render deploy, unwritable on a Lambda, and since 2026-12-20 answered by the site's S3 bucket
  (`NoSuchKey`), which is how every PDF in the viewer turned into "This PDF can't be shown here". The disk is used only
  with no store configured (local dev). Records saved before the fix may still hold a `/uploads/resources/…` address:
  those files are gone and need re-uploading (`KNOWN_ISSUES.md`).
- **A link** needs a name and an http(s) address; it is stored as `text/uri-list`.
- A parent folder that was deleted meanwhile answers 400 `folderGone` and the page goes back up a level.
- Names are trimmed; a **folder name's inner spaces collapse** to one.

## Rename · Move · Replace · Change link · Pin · Delete

- **Rename / Move / Pin** are one `PATCH /:id` (`{ name?, parentId?, pinned? }`); **Replace** is `PUT /:id` with a new
  file (or a new link address — "Change link").
- A move checks both ends; a folder can't move into itself; a built-in folder can't move at all.
- **Delete** removes a folder with everything inside it, and the stored files, together; it can't be undone.

---

## File viewer

Pictures and PDFs open in `FileViewer` (pdf.js via `src/components/shared/viewer/`, **shared with the card receipt
viewer — a change to the shared viewer changes both screens; check both**): zoom, pinch, all pages, **‹ ›** through
the folder. **A new browser tab is offered only if a PDF can't be drawn.** Other kinds download or open as a link.

---

## On a phone

Cards instead of a table, a **bottom sheet** for a row's actions (`ActionSheet`), the round **+** above the phone
bar, and the list has no `Pagination` bar. Pop-ups and sheets with a text box follow
"Phones: pop-ups, sheets and the iPhone keyboard" in `CLAUDE.md`.

---

## Not built / not verified

- **Never opened in a real browser or with real logins.** Check: desktop, tablet, phone, light and dark, a
  View-only login, a Seattle login, drag-and-drop, a 150 MB upload and a multi-page PDF on an iPhone.
- **A renamed location leaves its old folder and gets a new one** (folders are matched by place, never by name, and a
  rename is a new place); nothing moves the files across.
- Run `npm run pg:migrate -- --apply` on Render for `0043` — a deploy alone doesn't, and every read fails without it.
- The old Dashboard addresses (`/api/sales-dashboard/*`, and the legacy `/resources` routes) still answer as aliases
  with the same switches and rules; they are listed under "Cleanup due" in `KNOWN_ISSUES.md`. A new route goes on
  `/api/team-files` only.

---

## Where the rules live

| What | Where |
|---|---|
| List, kinds, names, tree, upload and delete wording | `src/utils/teamFiles.ts` (tested) |
| Who sees / changes which folder; Nation Wide; the roots | `src/utils/teamFilesScope.ts`, `src/services/teamFileRoots.ts` (tested) |
| The three switches and the migration | `src/utils/teamFilesAccess.ts` (tested) |
| API | `src/routes/teamFiles.ts` (+ `teamFilesRoots.test.ts`) at `/api/team-files` |
| Data (Mongo / Postgres) | `src/db/teamFiles/` (parity tests) |
| Page, uploads, viewer | `src/features/teamFiles/` |

Design canvases: claude.ai artifacts **Team Files Build** (https://claude.ai/artifact/Ts8Pm4YaRnRBjYwCiqBL4X) and the
older **Team Files Page Canvas** (https://claude.ai/artifact/NRBYg5zf4Ycw8NCuMrpd97).
