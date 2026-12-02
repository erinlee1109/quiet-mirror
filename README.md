# The Quiet Mirror

A real-time webcam mirror that shows visitors their own face with the quiet, easy-to-miss signs of depression. It's built for healthcare exhibitions and awareness stands, to start a conversation about mental health.

The page is static (HTML, CSS and JS only), so it runs on GitHub Pages. All processing happens in the visitor's browser and nothing is recorded or uploaded.

## What the filter does

Face tracking uses [MediaPipe Face Landmarker](https://developers.google.com/mediapipe/solutions/vision/face_landmarker) with 478 points and up to 3 faces. A WebGL2 shader then applies these changes:

| Sign | How |
|---|---|
| "Grief" brow: inner brows lift, outer brows drop | Gaussian warp around brow landmarks |
| Heavy upper eyelids | small warp on the upper lid |
| Mouth corners turned down, slight chin tension | warp around the mouth corners and chin |
| Slightly gaunter face | cheeks and jaw pulled toward the midline |
| Tired, shadowed eyes | darker under-eye areas, hollow sockets, faint red lower rims |
| Pallor | less flush, slightly sallow and flatter skin tone; lips lose some colour |
| A heavier atmosphere | slight overall desaturation and vignette |

All of these scale with face size and head tilt, so they track the visitor as they move.

## Publish on GitHub Pages

```bash
cd quiet-mirror
git init && git add . && git commit -m "The Quiet Mirror"
gh repo create quiet-mirror --public --source . --push
```

Then on GitHub go to **Settings → Pages → Build and deployment**, choose **Deploy from a branch**, then `main` and `/ (root)`. The site goes live at `https://<you>.github.io/quiet-mirror/`.

The camera only works over HTTPS (GitHub Pages provides it) or on `localhost`.

## Run locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## At the stand

- Grant camera access once. After that the mirror skips the start screen on reload.
- Press **F** for fullscreen. The cursor and settings button hide after 3 seconds. Where the browser supports it, a screen wake lock keeps the display on.
- The **Subtle – Strong** slider at the top of the screen sets how strong the effect is (0–160%). Like the settings button, it hides when nobody is using the mouse or touchscreen and comes back on a move or tap.
- The **⚙** button (or **S**) opens the settings, which are saved on that device: view, strength, zoom, reveal, follow face, text, mirror and camera.
- For a locked-down kiosk, Chrome can run with `--kiosk --use-fake-ui-for-media-stream "https://<you>.github.io/quiet-mirror/?autostart"`.

| Key | Action |
|---|---|
| 1 / 2 / 3 | Side by side / full filtered / full, slowly fading in and out |
| ↑ / ↓ | Strength ±10% |
| H | Show or hide text |
| F | Fullscreen |
| R | Replay the reveal |
| S | Settings |

### Views

- **Side by side** (default): the normal image and the filtered image, like a before/after. On portrait screens the two are stacked.
- **Full**: only the filtered image. When someone steps in, the effect fades in over about 4 seconds.
- **Breathe**: only the filtered image, slowly moving between normal and filtered (`period` seconds per cycle). It works well on a large screen visitors walk past.

### URL parameters

Every setting can be set in the link, which is useful for different screens or languages. URL values aren't saved.

```
?mode=full&strength=1.3&zoom=1.6&text=0
?labelA=Jij&labelB=Jij,%20met%20een%20depressie&headline=Zou%20je%20het%20herkennen%3F
?help=Need%20to%20talk%3F%20Call%20113%20or%20visit%20113.nl
```

| Param | Default | |
|---|---|---|
| `mode` | `split` | `split`, `full`, `breathe` |
| `strength` | `1` | 0–1.6; raise it for screens seen from a distance |
| `zoom` | `1.25` | 1–2.5 |
| `reveal` / `revealSeconds` | `1` / `4` | fade the effect in when a visitor arrives |
| `period` | `12` | seconds per cycle in breathe mode |
| `autoFrame` | `1` | keep the face centred |
| `mirror` | `1` | mirror the image like a real mirror |
| `text` | `1` | show the caption band |
| `headline`, `caption`, `help`, `labelA`, `labelB` | | replace any of the on-screen text |
| `autostart` | | skip the start button |
| `src` | | use an image or video URL instead of the camera, for testing |

**Change `help` to a support line for your country.** The default text deliberately names no phone number.

## Offline use

Exhibition Wi-Fi is often unreliable. To bundle the face-tracking files (about 10 MB) with the site, run:

```bash
./scripts/vendor-offline.sh
```

Then commit `vendor/`. The app uses `vendor/` automatically when it exists and falls back to the CDN otherwise.

## A note on framing

The filter is a provocation to start a conversation, not a depiction of what depression "looks like". Many people with depression look exactly like they always do. The on-screen text says this, and it's worth saying out loud at the stand too.
