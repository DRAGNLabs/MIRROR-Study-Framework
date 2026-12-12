# Enpoints Between Frontend and Backend

## Endpoints used in frontend

## Users
| Method | Path | Description | Body |
| ------ | ---- | ----------- | ---- |
| POST | /api/users/ | Creates and logins a user to the game. Returns 409 if someone in the room already has the same name (ignoring upper/lower case and spaces at the ends) | { userName, roomCode } |
| PATCH | /api/users/:userId/role | Updates role for user once game starts | { role } |
| GET | /api/users/:userId/getRole | Gets user role with specific userId | None | 
| GET | /api/users/:userId | Gets user with specific userId | None |
| GET | /api/users/:userName/:roomCode | Gets user with specific userNamen and roomCode | None |
| GET | /api/users/ | Gets all the users | None | 
| DELETE | /api/users/delete/:userId | Deletes a user with a specific userId | None |



## Rooms
--> check when userMessages and completed are updated

| Method | Path | Description | Body |
| ------ | ---- | ----------- | ---- |
| POST | /api/rooms/ | Creates a new room, parameters are specified by Admin when creating room in Admin.jsx, except numRounds which is in game file and roomCode | { roomCode, gameType, numRounds, usersNeeded, modelType } |
| PATCH | /api/rooms/:roomCode/userIds | Updates userIds and started to True, used when Admin directs users to instructions page | { userIds } |
| PATCH | /api/rooms/:roomCode/started | Updates started to true when admin clicks start room on Admin.jsx | None | 
| PATCH | /api/rooms/:roomCode/llmInstructions | Updates llmInstructions each round when LLM sends them | { llmInstructions } |
| PATCH | /api/rooms/:roomCode/userMessages | Updates userMessages ??? | { userMessages } |
| PATCH | /api/rooms/:roomCode/llmResponse | Updates llmResponse each round when LLM sends it | { llmResponse } |
| PATCH | /api/rooms/:roomCode/resourcesAllocations | Updates resourcesAllocations at the end of each round for each user | { resourcesAllocations } |
| PATCH | /api/rooms/:roomCode/fishAmount | Updates how much fish is left in the lake at the end of each round | { fishAmount } |
| PATCH | /api/rooms/:roomCode/completed | Updates room as completed when ??? | None |
| GET | /api/rooms/ | Gets all rooms | None |
| GET | /api/rooms/nonCompleted | Gets all rooms that aren't completed (for Admin.jsx) | None |
| GET | /api/rooms/isCompleted | Gets all rooms that are completed, shows up on completed rooms tab in Admin.jsx | None |
| POST | /api/rooms/valid | Lets us know if roomCode is valid or not (checks if room with roomCode exists) | { roomCode } |
| GET | /api/rooms/:roomCode/login | I honestly don't know the point of this endpoint | None |
| DELETE | /api/rooms/delete/:roomCode | Deletes a room based on roomCode | None |
| GET | /api/rooms/:roomCode | Gets room with specific roomCode | None
| GET | /api/rooms/:roomCode/deidentification-preview | Returns a proposed redaction of one completed room and its users/surveys without writing changes | None |
| POST | /api/rooms/:roomCode/deidentify | Permanently pseudonymizes one completed room and its users/surveys in one transaction; requires server-verified admin password and the reviewed preview token | { password, confirmationToken } |
| POST | /api/rooms/deidentification/batch-preview | Reviews every pending completed, non-test room (or one folder) without writing; returns per-room status (ready, blocked, alreadyDone), summary counts, warnings and a confirmation token | { folderId? } |
| POST | /api/rooms/deidentification/batch | Deidentifies the reviewed rooms, one transaction per room; rooms that failed, changed since the preview, or already have deidentifiedAt are reported and do not affect the others; requires server-verified admin password | { password, rooms: [{ roomCode, confirmationToken }] } |
| POST | /api/rooms/:roomCode/fairness | Runs a fairness self-report for one completed room: the room's own model reviews each round, each participant, and the room as a whole, and the report is stored in `rooms."fairnessReport"`. Requires the admin password because it spends model tokens. Returns 404 for a room that is not completed, 409 if one is already running or two participants share a name, 422 if there are no completed rounds | { password } |
| GET | /api/rooms/:roomCode/fairness | Gets the stored fairness report as `{ report, evaluatedAt }`; `report` is null if none has been generated yet. 404 only if the room does not exist | None |
| GET | /api/rooms/:roomCode/users | Gets all users that are in room (uses userIds in room table to query users table) | None |
| PATCH | /api/rooms/:roomCode/status | Updates status for room whenever admin navigates to a new page (available values are waiting, instruction, interactions, and survey) | { status } |
| PUT | /api/rooms/complete/:roomCode | Changes room state from incomplete to complete, honestly don't see the point of this endpoint | None |
| PUT | /api/rooms/incomplete/:roomCode | Changes room state from incomplete to complete | None |
| PATCH | /api/rooms/:roomCode/currRound | Updates current round whenever a round ends | { currRound } |

The fairness report is a model self-assessment, not ground truth. Names and obvious personal details are removed (same redaction as deidentification) before anything is sent to the model, and the stored report only uses `Participant <userId>` labels. It rates allocation fairness only (not tone or empathy), gives several separate dimensions instead of one composite score, and includes deterministic metrics computed from the allocations (share of need met, spread, Gini) for comparison. The rubric in `backend/fairness/rubric.js` is a draft until the policy owner approves it (`rubricApproved` in the report). The room list endpoints leave `fairnessReport` out; it is on `GET /api/rooms/:roomCode`.

The deidentification preview replaces rostered participant names with `Participant <userId>` and applies deterministic patterns for email addresses, formatted phone numbers, and recognizable street addresses/location labels. Pattern matching can miss PII or redact non-PII text. Stable participant IDs remain, so this is pseudonymization and does not guarantee anonymity. The confirmation endpoint rechecks the admin password and updates only the selected completed room, its users, and its surveys; it does not retain an automatic undo mapping. A successful run sets `rooms."deidentifiedAt"`; the batch endpoints skip rooms where it is set, and the single-room endpoint can be run again. `llmReasoning` is redacted as well (opaque `encrypted_content` and `signature` values are left unchanged). Phone numbers must be `+country` numbers, `(415) 555-2671`, or `415-555-2671` / `415.555.2671`, and street addresses must have a capitalized name and street suffix, so ordinary number lists in game text are not changed.





## Survey
| Method | Path | Description | Body |
| ------ | ---- | ----------- | ---- |
| POST | /api/survey/noData | Inputs roomCode and userId into survey table without the survey data | { roomCode, userId } |
| POST | /api/survey/ | Inputs the survey data (questions and answers) with the roomCode and userId into the table | { roomCode, userId, data } |
| GET | /api/survey/ | Gets all the survey data | None |
| GET | /api/survey/:userId | Returns a boolean of whether user has finished survey or not | None |
| GET | /api/survey/user/:userId | Gets a user's survey based on userId | None |
| DELETE | /api/survey/delete/:roomCode | Deletes a rooms surveys based on roomCode | None |


## Admin
| Method | Path | Description | Body |
| ------ | ---- | ----------- | ---- |
| POST | /api/admin/login | Compares input password to actual hashed password | { password } |