# ContainerLog Product Specification

**Document status:** Current product and implementation specification  
**Product:** ContainerLog  
**Primary URL:** `https://containerlog.net`  
**Platform:** Phone-first progressive web app (PWA)  
**Audience:** Households that need to remember what is stored in physical containers

## 1. Product summary

ContainerLog lets a household attach a description and optional photo to a physical
storage container using a QR sticker. A household member scans the sticker or enters
its number manually, records what is inside, and later scans or searches to retrieve
and edit the entry.

The app is intentionally simple:

- One shared household identity
- No individual user accounts
- No passwords or email addresses
- One shared household username
- Cloud storage scoped to that household
- Local cached data for continued use when offline
- A fast camera-first workflow

## 2. Goals

### Primary goals

1. Make it fast to identify the contents of a physical storage container.
2. Let multiple members of one household use the same container list.
3. Make the app usable on a phone in a garage, shed, attic, or storage room.
4. Continue showing previously synced data when the network is unavailable.
5. Keep the data model and user experience simple enough for non-technical users.

### Secondary goals

1. Support optional photos of container contents.
2. Remember frequently used descriptions for quick reuse.
3. Allow users to search, edit, delete, export, and restore household data.
4. Make it easy to invite another household member by sharing the app URL and
   household username.

### Non-goals

- Individual accounts or permissions within a household
- Fine-grained roles or administration
- Passwords, email addresses, password recovery, or email verification
- Magic links or one-time verification codes
- High-security identity verification
- Inventory quantities, financial values, barcode cataloguing, or shopping lists
- Native iOS or Android applications

## 3. Terminology

| Term | Meaning |
|---|---|
| Household | The shared data space for one family, household, or storage group |
| Household username | The globally unique name used to access a household |
| Household ID | Permanent internal UUID for a household; never shown to users |
| Sticker | A QR label attached to a physical container |
| Sticker number | The decoded QR value used as the container's unique key within a household |
| Container entry | The saved contents, optional photo, and timestamps for one sticker |
| Previous entry | A description previously saved by the same household |
| Cached data | The most recently synced household data stored on the current device |

## 4. Household identity and access

### 4.1 Identity model

Each household has:

- A permanent UUID `household_id`
- A globally unique `household_username`
- A creation timestamp

The household username is the only information required to access the household.
Anyone who knows it can join the same household. This is an intentional
convenience-oriented design, not a high-security authentication system.

### 4.2 Username rules

The server must:

- Trim leading and trailing spaces.
- Convert the username to lowercase before checking or storing it.
- Accept only lowercase letters, numbers, hyphens, and underscores.
- Require 3–30 characters.
- Require the first and last characters to be letters or numbers.
- Enforce uniqueness in the database, not only in the browser.
- Reserve a username atomically when creating a household.

The effective allowed pattern is:

```text
^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$
```

### 4.3 Login/create flow

The login screen contains:

- Label: `Household username`
- Username text input
- Short username-format hint
- One primary button: `Continue`

When `Continue` is pressed:

1. The browser trims and lowercases the entered username.
2. The app attempts to join an existing household with that username.
3. If the server reports that no household exists, the app attempts to create it.
4. If creation succeeds, the new household is immediately active.
5. If the username is already taken due to a race, the server returns a clear error
   and the user is asked to choose another username.
6. The server returns the household UUID and canonical username.
7. The browser stores the authenticated household in its signed cookie session.
8. The app loads that household's containers and history.

Household creation requires connectivity. Existing household use may continue with
cached data when connectivity is unavailable.

### 4.4 Session behavior

- The server stores the household UUID in a signed, HTTP-only cookie named `hid`.
- The cookie is signed with the server's session secret.
- The cookie has a one-year maximum age.
- Container and history routes require a valid authenticated household.
- The internal UUID is never displayed in the UI.
- `GET /api/auth/me` returns the current household's canonical username.
- Sign out clears the cookie and returns the app to the login screen.

### 4.5 Shared access expectations

To share access with another household member:

1. Share `https://containerlog.net`.
2. Share the household username shown in the Help menu.
3. The other person enters the username and taps `Continue`.

There is no separate member invitation or approval flow.

## 5. Main application experience

### 5.1 Header

The authenticated app header shows:

- ContainerLog branding
- Current container count/status line
- Help button
- Sign-out button

### 5.2 Main controls

The main screen contains, in order:

1. Short instruction explaining that scanning detects whether a sticker is new or
   already logged.
2. `Scan sticker` button.
3. Manual sticker-number input and `Go` button.
4. Search input.
5. Search clear button, visible only when the search input has text.
6. Container list or empty state.

### 5.3 Container list

Each row displays:

- Contents description, or `(no contents noted)` when empty
- Sticker number
- Last-created/updated date information
- Optional thumbnail on the right when a photo exists

Rows are ordered by most recently updated first.

Tapping a row opens the editable entry sheet directly. There is no separate
read-only recall screen.

### 5.4 Empty and loading states

If no containers exist, display:

```text
No containers logged yet.
Scan a sticker to add the first one.
```

During initial loading, the header may show a loading state. The authenticated
application must not be shown before authentication has been checked.

## 6. Scanning and manual entry

### 6.1 Camera scan flow

When `Scan sticker` is tapped:

1. Open the camera overlay.
2. Request rear-camera permission.
3. Start QR detection.
4. Display a clear camera hint such as `point at sticker`.
5. On the first successful decode, ignore further decodes.
6. Stop and clear the camera before opening the next UI state.
7. Vibrate briefly when supported.
8. Determine whether the sticker is already in the household cache/data.
9. Show the scan-success feedback overlay.
10. After the feedback finishes, open the entry sheet.

The scan handler must be guarded against duplicate QR callbacks so one scan cannot
open two sheets.

### 6.2 Scan-success feedback

Every successful camera scan must show the same feedback for both:

- A new sticker
- An already logged sticker

The feedback must:

- Cover the screen with a green success overlay.
- Show a large white checkmark.
- Show the decoded sticker number.
- Appear after the camera has closed.
- Remain visible for approximately 600 ms.
- Fade out before the entry sheet opens.
- Work even if the CSS transition completion event is not delivered.

The success overlay is scan-only. Manual `Go` entry must open the entry sheet
without showing the scan-success overlay.

### 6.3 Camera failure states

If permission is denied, show an actionable message explaining how to allow camera
access. If the camera is unavailable or the scanner fails, show the error in the
camera overlay and allow the user to cancel or retry.

### 6.4 Manual entry

The manual input accepts a sticker number. Tapping `Go`, or pressing Enter while
focused in the field:

- Trims the value.
- Does nothing for an empty value.
- Uses the same new-versus-existing routing as a scan.
- Does not display scan-success feedback.

## 7. Entry sheet

### 7.1 New sticker

For a sticker not currently known to the household:

- Open the entry sheet with the sticker number visible.
- Show an empty contents field.
- Hide the Delete button.
- Show `Add photo`.
- Show `Cancel` and `Save`.

### 7.2 Existing sticker

For a known sticker:

- Open the same entry sheet directly in editable mode.
- Populate the saved contents.
- Show the saved photo if present.
- Show `Replace photo` when a photo exists.
- Show Delete, Cancel, and Save.

### 7.3 Description

The contents field is a multiline text area. The user may:

- Enter a new description.
- Replace the existing description.
- Leave it empty.
- Select a previous household description from the dropdown.

### 7.4 Previous entries

The dropdown contains descriptions previously saved by the same household.

Ordering:

1. Highest use count first.
2. Most recently updated as the tie-breaker.

Selecting an item copies its text into the contents field and resets the dropdown
to its placeholder state.

Previous entries are household-scoped and persist in the cloud.

### 7.5 Photos

The user may take or choose an image from the device.

Before upload/storage, the browser should:

- Respect EXIF image orientation where supported.
- Resize the longest dimension to a maximum of 800 pixels.
- Encode as JPEG at approximately 70% quality.
- Show the image preview in the sheet.

The user may remove or replace a photo before saving. A saved photo is stored
alongside its container description and shown in the list and entry sheet.

### 7.6 Save

On Save:

1. Disable the Save button to prevent duplicate requests.
2. Trim the contents text.
3. Persist contents and photo to the current household's container record.
4. Add non-empty contents to household history.
5. Update the local in-memory list.
6. Refresh the local cache.
7. Close the sheet.
8. Show a brief success message.

If saving fails, keep the entry sheet open and show a retryable error.

### 7.7 Cancel

Cancel closes the sheet without saving unsaved description or photo changes.

### 7.8 Delete

Delete is available only for an existing entry.

First tap:

- Changes the button text to `Tap again to delete`.
- Changes the button to red.
- Starts a three-second confirmation timeout.

Second tap within the timeout:

- Deletes the current household's record.
- Closes the sheet.
- Refreshes the list and cache.
- Shows a deletion confirmation.

If the timeout expires, restore the normal Delete button.

## 8. Search

The search input filters the current household's container list as the user types.
Search must match against:

- Sticker number
- Contents description

Matching is case-insensitive and substring-based.

When the search input is non-empty:

- Show a clear `✕` button inside the search field.
- Keep the clear button accessible by keyboard and touch.

When the clear button is tapped:

- Empty the search input.
- Restore the complete container list.
- Keep focus in the search input.
- Hide the clear button.

## 9. Offline and synchronization behavior

### 9.1 Normal online load

After authentication:

1. Fetch all containers for the current household.
2. Replace the in-memory list with the server response.
3. Write the response to local storage.
4. Hide the offline banner.
5. Render the list.

### 9.2 Offline fallback

If the server cannot be reached:

- Read the most recent local household cache.
- Display cached containers when available.
- Show an offline banner with the approximate sync age.
- Provide a Retry button.

If no cache exists, show an empty list with a warning that scanning may not
reliably distinguish a known sticker from a new sticker until reconnection.

### 9.3 Routing while offline

Before deciding whether a scanned sticker is new or existing:

- Wait for the initial load request to settle.
- If the initial load failed, attempt a fresh fetch.
- If refresh fails, use the cached data for routing.
- Never assume a sticker is new merely because an asynchronous initial load has
  not finished.

### 9.4 Cache contents

The local cache contains the current household's latest known container map and a
sync timestamp. Photos may be stripped if local storage quota is exceeded.

The cache is a convenience cache, not the source of truth. The cloud database is
authoritative whenever reachable.

### 9.5 Sync conflict rule

The current implementation uses last-write-wins behavior through the server's
upsert operation. There is no merge UI or edit history for conflicting changes.

## 10. Help menu

The Help menu must explain:

- Scanning a sticker
- Adding a photo
- Editing and deleting
- Searching
- Typing instead of scanning
- Previous entries
- Buying stickers
- Sharing the app
- The current household account
- Cloud data and backups

### 10.1 Household identity section

The Help menu must show:

```text
Household username
[current canonical username]
[Copy username]
```

The username must come from the authenticated household record. Do not display the
internal household UUID.

When Copy username is tapped:

- Use the device Clipboard API.
- Show `Username copied` on success.

### 10.2 Share app section

The Help menu must include a Share action for `https://containerlog.net`.

On devices supporting the Web Share API:

- Open the native share sheet.
- Use a ContainerLog title and short description.

Otherwise:

- Copy the URL to the clipboard.
- Show `Link copied`.

## 11. Backups

### 11.1 Export

The Help menu provides `Download backup`.

The export contains:

- App identifier
- Export timestamp
- Container records keyed by sticker number
- Contents
- Optional photo
- Update timestamps

Export is limited to the authenticated household.

### 11.2 Restore

The Help menu provides `Restore from file`.

Restore must:

- Accept a JSON backup.
- Validate the backup shape.
- Upsert records into the current household only.
- Never change the current household identity.
- Report the number of imported entries.
- Refresh the list and cache after completion.
- Show a clear error for invalid files.

## 12. Data model

### 12.1 `households`

| Column | Type | Rules |
|---|---|---|
| `household_id` | UUID | Primary key; generated permanently |
| `household_username` | TEXT | Required; unique case-insensitively |
| `created_at` | TIMESTAMP WITH TIME ZONE | Required; defaults to current time |

Required database rule:

```sql
CREATE UNIQUE INDEX households_username_unique
ON households (LOWER(household_username));
```

### 12.2 `containers`

| Column | Type | Rules |
|---|---|---|
| `id` | SERIAL | Internal row identifier |
| `household_id` | UUID | Required foreign key to `households.household_id` |
| `sticker_id` | TEXT | Required |
| `contents` | TEXT | Nullable |
| `photo` | TEXT | Nullable; currently stored as an image data URL |
| `created_at` | TIMESTAMP WITH TIME ZONE | Required |
| `updated_at` | TIMESTAMP WITH TIME ZONE | Required |

Required uniqueness:

```text
(household_id, sticker_id)
```

### 12.3 `history`

| Column | Type | Rules |
|---|---|---|
| `id` | SERIAL | Internal row identifier |
| `household_id` | UUID | Required foreign key |
| `text` | TEXT | Required |
| `count` | INTEGER | Required; defaults to 1 |
| `updated_at` | TIMESTAMP WITH TIME ZONE | Required |

Required uniqueness:

```text
(household_id, text)
```

## 13. API contract

All API paths are under `/api`. Protected routes require the signed `hid` cookie.

### 13.1 Authentication

#### `GET /api/auth/me`

Returns the current household:

```json
{
  "householdId": "uuid",
  "householdUsername": "family-storage"
}
```

Returns `401` when unauthenticated or when the household no longer exists.

#### `POST /api/auth/login`

Request:

```json
{
  "username": "family-storage"
}
```

Behavior:

- Normalise the username.
- Find the household case-insensitively.
- Set the signed `hid` cookie.
- Return the household record.

Returns `404` when no household exists.

#### `POST /api/auth/register`

Request:

```json
{
  "username": "family-storage"
}
```

Behavior:

- Normalise and validate the username.
- Insert the household atomically.
- Set the signed `hid` cookie.
- Return the new household record.

Returns:

- `400` for invalid username format.
- `409` when the username is already taken.

#### `POST /api/auth/logout`

Clears the signed household cookie and returns `204`.

### 13.2 Containers

#### `GET /api/containers`

Optional query:

```text
q=<substring>
```

Returns the authenticated household's containers ordered by descending
`updatedAt`.

#### `GET /api/containers/:stickerId`

Returns one container belonging to the authenticated household or `404`.

#### `PUT /api/containers/:stickerId`

Request:

```json
{
  "contents": "Winter blankets",
  "photo": "data:image/jpeg;base64,..."
}
```

Creates or updates the record using the household/sticker composite key.

#### `DELETE /api/containers/:stickerId`

Deletes only the matching sticker in the authenticated household. Returns `204`
on success.

#### `GET /api/stats`

Returns household-scoped counts and up to five recently updated records.

#### `GET /api/export`

Returns the authenticated household's backup JSON.

#### `POST /api/import`

Validates and upserts backup records into the authenticated household.

### 13.3 History

#### `GET /api/history`

Returns household-scoped previous entries ordered by count and recency.

#### `POST /api/history`

Request:

```json
{
  "text": "Winter blankets"
}
```

Trims the text and increments an existing household-scoped history record or
creates a new one.

### 13.4 Health

#### `GET /api/healthz`

Returns a successful health response for workflow/deployment checks.

## 14. Security and privacy requirements

The product explicitly prioritises ease of shared household access over strong
identity assurance.

Required protections:

- Never trust a household ID supplied by the browser for data queries.
- Derive household scope from the signed server cookie.
- Apply household scope to every container, history, import, export, and stats query.
- Enforce username uniqueness in PostgreSQL.
- Do not expose the internal household UUID in the UI.
- Do not log passwords, secrets, cookies, or raw photo data.
- Use the configured session secret through environment secrets.
- Escape user-provided text before inserting it into HTML.
- Keep credentials and session identifiers out of localStorage.

Known product tradeoff:

- Anyone who knows a household username can access its data. This is intentional
  and must be described clearly in user-facing help copy.

## 15. Accessibility and responsive behavior

- The primary experience must work comfortably on a phone in portrait orientation.
- All buttons must be reachable by touch and keyboard.
- Every icon-only button needs an accessible label.
- Focus must be visible on form controls.
- The scan success overlay must not rely on color alone; the checkmark and sticker
  number provide the confirmation.
- Error and success messages must be readable without requiring visual inspection
  of a transient animation.
- Text must remain usable at narrow mobile widths.
- Long descriptions and sticker numbers must not break the layout.
- The entry sheet and Help sheet must be dismissible by their visible Close/Cancel
  controls and backdrop interaction.

## 16. Non-functional requirements

### Performance

- Main screen should render from cache quickly after authentication.
- Scan result feedback should begin immediately after camera shutdown.
- Container list rendering should remain responsive for normal household sizes.
- Photo processing should happen client-side before upload.

### Reliability

- Duplicate scanner callbacks must not create duplicate sheets or saves.
- Slow initial API responses must not cause a known sticker to be treated as new.
- Temporary API failures must not erase cached data.
- A failed save or delete must leave the user able to retry.
- CSS animation completion must have a timeout fallback.

### Compatibility

- Modern mobile browsers with camera access.
- Browsers supporting the Web Share API should use native sharing.
- Browsers without Web Share should use clipboard fallback.
- The app should remain useful without camera access through manual sticker entry.

## 17. User-visible copy

Core labels and messages:

| Situation | Copy |
|---|---|
| Username field | `Household username` |
| Login action | `Continue` |
| Username format hint | `3–30 characters — letters, numbers, hyphens, underscores.` |
| Empty username | `Enter a household username.` |
| Unknown username | `No household found with that username.` |
| Duplicate username | `That username is already taken. Choose another.` |
| Scan action | `Scan sticker` |
| Manual input | `or type a code manually` |
| Search input | `Search containers or contents…` |
| Empty list | `No containers logged yet. Scan a sticker to add the first one.` |
| Success feedback | `✓` plus the sticker number |
| Account label | `Household username` |
| Copy confirmation | `Username copied` |
| Share action | `Share containerlog.net` |
| Share fallback confirmation | `Link copied` |

## 18. Acceptance criteria

### Household access

- [ ] A user can create a household with a valid username and no password.
- [ ] A second device can enter the same username and see the same containers.
- [ ] Usernames are normalised consistently.
- [ ] Two simultaneous creates cannot reserve the same username.
- [ ] Invalid usernames receive an understandable error.
- [ ] Sign out removes access to protected data.
- [ ] The Help menu shows the current username but not the UUID.

### Container workflow

- [ ] A new QR sticker opens an empty editable sheet.
- [ ] An existing QR sticker opens its saved contents and photo.
- [ ] The scan-success overlay appears for both new and existing stickers.
- [ ] The overlay appears after camera shutdown and before the sheet.
- [ ] Manual `Go` entry does not show the scan-success overlay.
- [ ] Duplicate QR callbacks cannot open multiple sheets.
- [ ] Save persists contents and optional photo.
- [ ] Edit updates the existing record rather than creating a duplicate.
- [ ] Delete requires a second confirmation tap.
- [ ] Cancel discards unsaved changes.

### Search and history

- [ ] Search matches sticker numbers and contents.
- [ ] Search updates as the user types.
- [ ] Clear search restores every container.
- [ ] Previous entries belong only to the current household.
- [ ] Previous entries are ordered by frequency and recency.

### Offline behavior

- [ ] Cached containers are visible when the API is unavailable.
- [ ] The offline banner identifies that data is cached and gives its age.
- [ ] Retry attempts to reconnect.
- [ ] A slow initial load cannot misclassify a known sticker.
- [ ] Offline routing uses the most recent valid cache.

### Sharing and backups

- [ ] Native share works where supported.
- [ ] Clipboard fallback works where native sharing is unavailable.
- [ ] Username copy works and confirms success.
- [ ] Export is household-scoped.
- [ ] Import cannot write into another household.

## 19. Current implementation map

| Area | Current location |
|---|---|
| Main PWA UI and client logic | `artifacts/container-log/index.html` |
| Auth routes | `artifacts/api-server/src/routes/auth.ts` |
| Auth middleware | `artifacts/api-server/src/middlewares/requireAuth.ts` |
| Container routes | `artifacts/api-server/src/routes/containers.ts` |
| History routes | `artifacts/api-server/src/routes/history.ts` |
| API application setup | `artifacts/api-server/src/app.ts` |
| Household schema | `lib/db/src/schema/households.ts` |
| Container schema | `lib/db/src/schema/containers.ts` |
| History schema | `lib/db/src/schema/history.ts` |
| Shared schema exports | `lib/db/src/schema/index.ts` |
| UUID auth migration | `scripts/migrate-to-uuid-auth.mjs` |

## 20. Future decisions

The following are intentionally not part of the current product contract and
should require an explicit product decision before implementation:

- Passwords, email addresses, or password recovery
- Individual household members
- Household ownership transfer
- Stronger access control
- Conflict resolution for simultaneous edits
- Server-side image/object storage instead of data URLs
- Background sync queue for offline writes
- Container categories, quantities, or locations
- Public/shared read-only links