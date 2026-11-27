# Migration gates

## Renderer first

1. Decode the same sample binary in both implementations. Compare response field names, selected keyset, site IDs, weather, visitor IDs and resource counts. **Node sample passed; current Python venv cannot load its cryptography DLL, so a fresh Python image baseline remains pending.**
2. Compare report metadata: four site totals, special-item totals, gate/rank and map transform parameters.
3. Render overview plus site 5/6/7/8. Check dimensions (maps 1280×1080), icon selection, missing-icon fallback, map rotation, position anchors, labels and export variants (`1+1`, `1+4`, `stitched`; PNG/JPG/WebP; DPI). **Node output generated and visually inspected; exact image parity remains pending.**
4. Keep reference PNGs outside Git until distribution rights and size are reviewed. Visual differences are reviewed before replacing the Python renderer.

## Bot and persistence

5. Migrate SQLite schema and verify existing per-QQ stamina and converter records, group settings, natural-time reminders and restart behavior. **One-time old-state import completed; final cutover needs a fresh snapshot and reminder review.**
6. Replay recorded OneBot v11 events: group/private uploads, duplicate notices, API responses, timeouts, send/recall errors and disconnect/reconnect. **Simulated private/group uploads and transport tests pass; real NapCat/OpenQQ testing is pending.**
7. Verify task transitions, output delivery, shutdown and no duplicate reminder or image sends. **Simulated job and timer tests pass; real protocol delivery remains pending.**
8. Verify the local admin UI, DB edits, logs and debug actions. **Preview/API tests pass; production Bot integration remains pending.** Only then switch the OneBot reverse WebSocket URL to the Node service.

The Python project remains usable until all gates pass. Both services must not consume the same bot connection simultaneously.
