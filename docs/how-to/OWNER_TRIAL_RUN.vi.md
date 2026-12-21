---
title: Hướng dẫn chạy thử với người dùng ngoài (App desktop, Bản đồ 3D, Thế giới thí nghiệm)
status: active
owner: maintainers
last_reviewed: 2026-12-21
review_cycle: per-release
language: vi
translation_of: OWNER_TRIAL_RUN.md
---

# Hướng dẫn chạy thử với người dùng ngoài

> *English version / Bản tiếng Anh: [OWNER_TRIAL_RUN.md](OWNER_TRIAL_RUN.md).*

Cập nhật theo nhánh chính `feat/ecological-selection` (`283bd659`, đến PR `#347`) dành cho chủ dự án theo các quyết định `QD-TRIAL`, `QD-REL09`, `QD-SCALE-TRIAL` và `MP-5.1` (xem [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md) và [`0.9.0.md`](../release/0.9.0.md)). Đây là bản dùng thử sơ khai (**prototype**) trước `1.0`: mục tiêu là quan sát sử dụng thực tế và thu thập ý kiến trung thực, không phải bản phát hành hoàn chỉnh.

Quy trình gồm ba bước, mỗi bước là điều kiện để chuyển sang bước sau:

1. **Chạy kiểm tra một mình trên máy Windows của chủ dự án** (~30 phút, §3), kiểm tra khởi động, dựng hình 3D, đo hiệu năng (`F3`), bộ nhớ, thoát tiến trình sạch và lưu/nạp lại trước khi mời người ngoài. Các bản desktop đóng gói thật đã được đo trên Dell Vostro 15 3530 (`Intel Iris Xe`, `1.000` sinh vật; xem [`2026-11-26-wv2-6-iris-xe-runbook.md`](../ai/planning/2026-11-26-wv2-6-iris-xe-runbook.md)), nên Bước 1 nhằm kiểm chứng đúng commit và bộ cài bạn dự định trình diễn.
2. **Buổi xem có hướng dẫn trên máy của bạn**, để người bạn tự cầm máy điều khiển (§5).
3. **Cài lên máy của người bạn** (§6, và các phiên người dùng ngoài `MP-5.1`), chỉ sau khi Bước 1 và Bước 2 hoàn tất không có lỗi nghiêm trọng.

## 1. Điều kiện trước khi bắt đầu và trạng thái nhánh hiện tại

Toàn bộ điều kiện ban đầu của `QD-TRIAL` và các thẻ gia cố bản desktop `0.9` cốt lõi đã được merge vào `feat/ecological-selection` (`283bd659`). Có thể kiểm tra bất kỳ PR đã merge nào bằng `gh pr view <số> --json state -q .state`, lệnh sẽ in `MERGED`.

| Hạng mục | PR / Mốc đã merge | Trạng thái / Vai trò trong buổi thử |
|---|---|---|
| `B1` thân sinh vật liền & 3 mức LOD | `#153` | Sinh vật `SkinnedMesh` liền mạch ở cự ly gần, có mắt trang trí ở phía trước |
| `W2-lite` điều khiển mở thế giới thí nghiệm | `#159` | Khởi chạy manifest thí nghiệm tích hợp sẵn (`SEL2-P selected`) ở chế độ chỉ xem |
| `W3-lite` địa hình PBR CC0, cây cối & sửa shader | `#162` (cùng `#161`, `#172`) | Phủ vật liệu PBR địa hình, cây instanced, horizon AO, sửa sông và bảng màu |
| `LAND1` phân biệt đất và nước | `#166` (cùng `#176`) | Giữ sinh vật và vị trí sinh ban đầu trên phần đất đi được |
| `REL09-CI` workflow build bộ cài chưa ký | `#233` | `.github/workflows/release-build.yml` build artifact chưa ký cho Windows `.exe`/`.msi` và macOS `.dmg`/`.app` (lưu `14` ngày) |
| `WV2-7` + `WV2-BIG-3` mô phỏng World v2 trên desktop | `#279`, `#332` | Mô phỏng desktop nạp sẵn thế giới `81,92 km` `BIG_4096_v2` `sim_256.anmw3` (`1.445.892` B, `sim_world_identity = 1d313005…`) và từ chối rõ ràng bản lưu cũ / `C01` lệch định danh |
| Pre-release gói tile `v0.9.0-internal` | Đã phát hành `2026-11-27` | Một tệp gói tile duy nhất `world_v2_1d313005_tiles.tar.gz` (`190.071.986` B, SHA-256 `4fdad1df3acd6ad32075365e754fbb56e5c511ff01ebaa47ae14d9267c7d7d0f`, ghi nhận trong [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md)) |
| `WV2-6-INSTR` bảng đo hiệu năng `F3` / `Perf` | `#338` | Hiển thị trực tiếp `Median FPS`, `p5 FPS`, draw calls (`cur / peak`) và xuất JSON `Record 60s` ngay trong bản release |
| `APP-EXIT`, `FE-MEM-1`, `FOUNDING-PREY` | `#344`, `#345`, `#346` | Dừng engine khi đóng cửa sổ cuối (đã có test headless, chưa đo lại thời gian trên Dell); giảm bộ nhớ DOM/worker/shadow (đã đo Chrome, còn chờ đo lại Dell WebView2); khôi phục tỷ lệ sáng lập `70%` con mồi / `30%` săn mồi |

Tạm dừng mọi agent đang build trên Windows trước khi chạy app desktop. Không bao giờ chạy mô phỏng song song với tiến trình biên dịch `cargo`/`rustc`, vì biên dịch Rust đồng thời sẽ làm cạn RAM và CPU trên laptop `16 GB`.

## 2. Lấy bộ cài, tự build và khởi chạy ứng dụng

### Cách A — Tải bộ cài từ CI (Khuyến nghị; không cần build Rust trên máy)

Workflow `.github/workflows/release-build.yml` (`Release Build`) tạo các gói chưa ký (`version: 0.1.0` cho tới lúc nâng số phiên bản phát hành theo `QD-REL09 G1`) cho **cả** Windows (`anima-engine-windows-installers`: `Anima-Engine_0.1.0_x64-setup.exe` và `.msi`) lẫn macOS (`anima-engine-macos-bundles`: `.dmg` và `.app`) với thời hạn lưu `14` ngày (xem [`INSTALL.md`](INSTALL.md)).

- **Kích thước Windows đã đo ở bản trunk v1 `B0` (`88b595a3`):** bộ cài NSIS `~28,8 MB` (`28.771.406` B); tệp `anima-engine.exe` sau cài `~76,3 MB` (`76.269.568` B).

Vì `release-build.yml` chỉ chạy theo `workflow_dispatch` (hoặc trên pull request có sửa tệp workflow) và artifact hết hạn sau `14` ngày kể từ lượt chạy, hãy khởi tạo lượt chạy mới nếu chưa có artifact còn hạn: mở thẻ **Actions** của kho mã nguồn, chọn **Release Build**, bấm **Run workflow** trên nhánh `feat/ecological-selection`, đợi chạy xong rồi tải `anima-engine-windows-installers` từ lượt chạy đó.

Ghi lại ID lượt chạy workflow, commit SHA và mã SHA-256 của bộ cài (`Get-FileHash <bộ-cài> -Algorithm SHA256`) trước khi cài đặt.

### Cách B — Tự build trên Windows 1 (Chỉ dùng worktree riêng)

Dùng một worktree riêng, không dùng thư mục làm việc của agent. Chạy trong PowerShell:

```powershell
cd D:\teamwork_projects\Anima-Engine
git fetch origin
git worktree add D:\teamwork_projects\anima-trial origin/feat/ecological-selection
cd D:\teamwork_projects\anima-trial
npm ci
npm run tauri:build
```

- Luôn dùng `npm run tauri:build`, **không** dùng `tauri build` trần. Lệnh trần thiếu `--features desktop`, âm thầm tạo ra bản thiếu tính năng (`default = []`) mà không báo lỗi.
- Lần build lạnh đầu tiên có thể mất 20–40 phút; Tauri có thể tự tải công cụ đóng gói (NSIS, WiX) ở lần đầu.
- File chạy: `.\src-tauri\target\release\anima-engine.exe` (hoặc `$env:LOCALAPPDATA\Anima-Engine\Anima-Engine.exe` sau khi chạy bộ cài NSIS, hoặc thư mục cài bạn đã chọn).
- Bộ cài: trong `.\src-tauri\target\release\bundle\` (thư mục `nsis\` và `msi\`).
- Ngân sách bundle trên trunk `283bd659` (`scripts/check_bundle_budget.mjs`): `WorldShowcase: 175 KiB`, `TOTAL_BUDGET_KIB: 2022 KiB`.
- Tính đến `2026-12-21`, cổng `npm audit` (`npm run check:audit`) đang đỏ vì `5` cảnh báo ở các gói chỉ dùng khi phát triển; không gói nào nằm trong bộ cài xuất xưởng.

### Kiểm tra máy trước khi chạy và lệnh mở từ PowerShell

Trước khi khởi chạy trên bất kỳ laptop nào (nhất là máy `16 GB` hoặc máy hai GPU):

1. Cắm **nguồn điện AC** và đặt Windows **Settings → System → Power & battery → Power mode** về **`Balanced`** trở lên (`Best Power Efficiency` giữ CPU Dell `i7-1355U` quanh `~1,7 GHz`).
2. Trên laptop hai GPU (ví dụ `Intel Iris Xe` + `NVIDIA MX550`), chỉ định rõ `anima-engine.exe` trong **Settings → System → Display → Graphics** (**Power saving** cho GPU tích hợp, **High performance** cho GPU rời), rồi xác nhận lại trong cột **Task Manager → GPU engine** (JSON của `F3` không ghi tên GPU).
3. Đóng trình duyệt, IDE, phần mềm quay màn hình và xác nhận còn **`>= 5 GB` RAM trống**, **không** có tiến trình `cargo`/`rustc` và **không** còn tiến trình `anima-engine.exe` chạy ngầm.

Chạy từ PowerShell để lưu log vào `trial-log.txt`:

```powershell
# Chạy thử sạch, không đụng hoặc tự nạp saves/autosave.json sẵn có:
$env:ANIMA_FRESH_START = "1"

# Số cá thể sáng lập: ~100 là mục tiêu dùng thử chung QD-SCALE-TRIAL (200 nếu muốn dày hơn;
# 1000 cho cổng đo Iris Xe; bỏ trống mặc định là 10; giới hạn trên là 10.000).
# Từ #346, khởi tạo sinh đúng 70% con mồi và 30% săn mồi.
$env:ANIMA_FOUNDING_POPULATION = "100"

# Tùy chọn: đặt ANIMA_MORTALITY="1" nếu muốn kiểm tra sống sót sinh thái 20 phút (bỏ trống = TẮT tử vong).
# Tùy chọn: đặt ANIMA_AUTOSTART="1" để mô phỏng tự chạy ngay khi mở.
# Tùy chọn: đặt ANIMA_TICK_CAPTURE / ANIMA_TICK_CAPTURE_OUT khi cần ghi thời gian tick backend.
# Tùy chọn: chỉ bỏ trống ANIMA_FRESH_START khi kiểm tra bước tự lưu/mở lại (§3).

.\src-tauri\target\release\anima-engine.exe 2>&1 | Tee-Object -FilePath trial-log.txt
```

## 3. Chạy thử một mình (~30 phút)

Đánh dấu từng dòng. Nếu mục nào hỏng, chụp màn hình và lưu `trial-log.txt` (cùng JSON xuất từ `F3` nếu có) gửi cho lead.

**Khởi động và nạp thế giới**

- [ ] App mở lên không có cửa sổ lỗi hay thanh báo lỗi màu đỏ.
- [ ] Nút chính ban đầu bị mờ với nhãn `"Đang dựng thế giới chung…"` rồi sáng lên thành **`"Bắt đầu mô phỏng"`** khi phần frontend khởi tạo xong.
  - *Lưu ý tách lớp thế giới ở trunk `283bd659`:* Backend desktop chạy mô phỏng trên thế giới `81,92 km` `BIG_4096_v2` `sim_256.anmw3` đóng gói sẵn (`1.445.892` B, `1d313005…`), trong khi màn hình 3D hiện vẫn sinh và lưu đệm địa hình v1 `2048²` `supercontinent`.
- [ ] Bấm **`"Bắt đầu mô phỏng"`**: trên Control Center 2D, `Số Ticks` tăng, `Backend FPS > 0`, `Số Agents hoạt động` khớp `ANIMA_FOUNDING_POPULATION`, và `Con mồi / Săn mồi` hiển thị xấp xỉ `70%` con mồi / `30%` săn mồi (`#346`).

**Bản đồ 3D** (nút **`"🏞️ Landscape Showcase"`**)

- [ ] Bản đồ 3D hiển thị bình thường (dòng chờ khi bộ đệm lạnh ghi `'Generating a huge 2048² world… (first run only — cached afterwards)'`).
- [ ] Ô thông tin trên HUD ghi **`"Simulated: … lakes · … trees · … food"`**. Nếu thấy **`"Synthetic fixture (not simulation output): …"`**, dừng lại và báo lead.
- [ ] Sinh vật đứng trên phần đất đi được, không đi trên biển (`LAND1`).
- [ ] Phóng to lại gần một sinh vật: thân liền có khớp nối, có mắt trang trí ở phía trước; đỏ/đỏ thẫm là thú săn mồi, xanh lá là con mồi; nhấp vào một sinh vật mở bảng **`Selected Agent`** (`agent_id`, `type`, `energy`, `hydration`, `segments`, `tick`).
- [ ] Dòng chú thích trên HUD hiển thị **`"Decoration, not simulated: fish, birds, wildlife, caves"`**, và bấm **`"Hide decoration"`** / **`"Show decoration"`** bật/tắt các lớp trang trí này trơn tru.
- [ ] **Mức đồ họa và bảng đo `F3`:** Mục `GPU` mặc định là **`Tự động`** (`AutoQualityMonitor`). Bấm chọn rõ một mức — **`Thấp`** (`Low`) trên GPU tích hợp (như `Intel Iris Xe`) hoặc **`Cao`** (`High`) trên GPU rời — rồi bấm **`F3`** (hoặc nút **`Perf`** trên HUD) để mở **`Perf Telemetry (F3)`**. Sau `30 s` làm nóng, bấm **`Record 60s`** và lưu lại `PerfReportJson` được tự chép vào clipboard (`median_fps`, `p5_fps`, `draw_calls.peak <= 60` ở mức `Thấp`). *(Không chỉ dựa vào số `{fps} FPS` đã làm mượt EMA trên HUD; lưu ý `per_system_ms` luôn là `'unavailable'` và cần tự ghi tên GPU.)*
  - *Mốc tham chiếu bản trunk `B0` (mức `Thấp`, `1.000` sinh vật, Dell `Intel Iris Xe`, [`2026-11-26-wv2-6-iris-xe-runbook.md`](../ai/planning/2026-11-26-wv2-6-iris-xe-runbook.md)):* median `21,51 FPS` / `p5` `7,81 FPS` / đỉnh `20` draw calls kèm khựng `1,8–2,1 s` (dưới ngưỡng mục tiêu `30 FPS` ở mức `1.000` sinh vật).
- [ ] Các chế độ camera (**`🌀 Quay`**, **`🕊 Bay`**, **`🚶 Đi bộ`**, **`🗺 Trên cao`**, **`🎬 Cine`**), nút **`⟲ Reset`**, thời tiết (`clear`/`rain`/`snow`/`fog`) và **tốc độ đồng hồ ngày/đêm 3D** (`0.5×`–`4×`, `▶ Play`/`⏸ Pause`, `☀ Luôn ban ngày`) hoạt động bình thường. *(Lưu ý: `0.5×`–`4×` chỉ tăng tốc chu kỳ ánh sáng ngày/đêm và âm thanh môi trường trong 3D, **không** tăng tốc nhịp tick của mô phỏng Rust.)*
- [ ] Bấm **`"⬅️ Trở về Simulation"`**: giao diện Control Center 2D quay lại bình thường và hiển thị đúng số sinh vật / trạng thái tick trực tiếp.

**Chạy bền (~20 phút)**

- [ ] Để màn hình 3D chạy liên tục 20 phút: không treo, không văng, không đen màn hình.
- [ ] Theo dõi **cả** `anima-engine.exe` lẫn mọi tiến trình con **`msedgewebview2.exe`** trong Task Manager (ghi lại mức RAM ở phút 1 và phút 20). *(Mốc đã đo: trên Dell `Intel Iris Xe` `16 GB` với `1.000` sinh vật, một tiến trình `msedgewebview2.exe` lên tới `4,35–4,65 GB`. Trunk đã có `FE-MEM-1` `#345` [đã đo Chrome]; vẫn cần đo lại thực tế trên Dell WebView2.)*
- [ ] **Kiểm tra sống sót sinh thái (chỉ áp dụng khi đặt `$env:ANIMA_MORTALITY = "1"` hoặc mở thế giới thí nghiệm):** Quần thể không chết hết trong 20 phút. *(Nếu để trống `ANIMA_MORTALITY`, cơ chế chết đói/khát mặc định tắt theo thiết kế.)*

**Thế giới thí nghiệm (`W2-lite`)**

- [ ] Trên thanh công cụ của Control Center 2D cạnh nút `"Bắt đầu mô phỏng"`, ô chọn **`Experiment world:`** (`SEL2-P selected (16 lakes, scale 0.63, 100 founders)`, hạt giống `780001`, `0` thú săn mồi) và nút **`"Open experiment world"`** hiển thị rõ.
- [ ] Bấm **`"Open experiment world"`**: hiện thanh thông báo chế độ chỉ xem (`Viewer only — background app threads run, so trajectories may differ from a headless experiment and do not reproduce an experiment`), mô phỏng chạy với `100` cá thể con mồi sáng lập, và khi mở 3D Showcase thì `16` hồ, `8` cây, thức ăn và sinh vật của manifest hiện trên bản đồ 3D.

**Thoát cửa sổ, lưu và mở lại**

- [ ] Đóng cửa sổ ứng dụng và kiểm tra trong Task Manager rằng **`anima-engine.exe` đã tắt hoàn toàn** (không còn tiến trình chạy ngầm ngốn CPU; đã sửa trên trunk ở `#344` `b93cff07` và kiểm bằng test headless, chưa đo lại thời gian trên Dell — với các bản trước `b93cff07`, phải tắt thủ công trong Task Manager).
- [ ] **Kiểm tra tự lưu và lưu thủ công (mở lại khi đã bỏ trống `ANIMA_FRESH_START`):** Cho chạy một lúc, đóng app để ghi `%APPDATA%\com.anima.engine\saves\autosave.json`, rồi mở lại — app **tự tiếp tục âm thầm** (không có hộp thoại hỏi) và không báo lỗi lệch thế giới. *(Đặt `ANIMA_FRESH_START="1"` sẽ cố ý bỏ qua việc ghi `autosave.json` khi thoát.)* Kiểm tra thêm **`Save State`** / **`Load State`** trên Control Center 2D bằng một tên bản lưu đơn giản (ví dụ `trial_check`). *(Bản lưu từ thế giới trước World v2 và `C01` cũ cố ý bị từ chối rõ ràng do kiểm tra định danh thế giới `BIG_4096_v2`.)*

Nếu gặp lỗi nghiêm trọng (văng, treo, sinh vật biến mất, bản đồ đen hoặc tràn bộ nhớ), **dừng ở đây**. Lead sửa trước rồi mới cho người ngoài xem.

## 4. Nói gì với người bạn (Trung thực)

Nên nói:

- Đây là bản dùng thử sơ khai trước `1.0` của một mô phỏng sự sống nhân tạo, nơi sinh vật tiến hóa qua nhiều thế hệ.
- Hình dạng mỗi cá thể được dựng từ các đốt, khớp và kích thước trong "bộ gen" của chính nó. Màu thể hiện vai trò (đỏ/đỏ thẫm = săn mồi, xanh lá = con mồi, sáng/tối theo năng lượng), không theo vùng khí hậu.
- Hồ, cây và thức ăn nêu trong ô `Simulated:` thuộc về mô phỏng. Cá, chim, thú nền và hang động chỉ để trang trí, và ứng dụng ghi rõ bằng dòng chú thích trên HUD `"Decoration, not simulated: fish, birds, wildlife, caves"`.
- Mắt và nhịp thở chỉ để trang trí. Thân sinh vật không vẽ theo tỷ lệ thật `1:1` so với khoảng cách thế giới — trên trunk v1 thân được vẽ bằng `0,32×` tỷ lệ tọa độ (`1,92` đơn vị vẽ / đơn vị mô phỏng so với `simScale = 6`) để khớp kích thước cây và hồ trang trí mà không chồng lấn quá khổ.
- Các thí nghiệm khoa học chính thức chạy không giao diện bằng CLI `anima-lab` tách khỏi UI. Ba thí nghiệm đăng ký trước đã có báo cáo `RESULT.md` merge trên trunk (`E2` `#59`: H1 không khác biệt do sàn năng lượng, não tiến hóa vẫn là tùy chọn; `E3b` `#252`: `192` lượt xác nhận, H1/H3 `insufficient_evidence`, H2 `equivalent_to_zero`; `SEL2-P2` `8e047948`: `144` lượt xác nhận trên `48` hạt giống, H1/H2/H3 `equivalent_to_zero` trong khoảng `±ln(1.10)`), `SEL2-P` (`#170`) dừng ở mức smoke đúng quy trình, `E3` (`#181`, `36` lượt) kết thúc với `insufficient_evidence`, và tiếp theo là `REPLAY-1` (quy luật đảo) cùng `LAW1` (`#253`).

Không nên nói:

- "Trí tuệ nhân tạo tự sống", "loài mới" hay "tiến hóa như thật". Dự án chưa đo và chưa khẳng định những điều đó.
- Rằng mọi thứ nhìn thấy trên bản đồ đều là mô phỏng: các lớp trang trí không phải.
- Rằng bấm `"Open experiment world"` trong app desktop sẽ tái lập chính xác từng bit một thí nghiệm khoa học headless: thanh thông báo trong UI ghi rõ đây chỉ là chế độ xem.

## 5. Buổi xem có hướng dẫn (~20 phút, bạn cầm máy)

1. **Toàn cảnh** (camera `🗺 Trên cao`): quan sát núi tuyết, rừng, sông, hồ và biển của thế giới.
2. **Quan sát kỹ một sinh vật**: phóng to và nhấp vào một cá thể để mở bảng `Selected Agent`; giải thích hình dạng đến từ bộ gen và mỗi cá thể một khác.
3. **Ăn, uống, săn**: quan sát sinh vật di chuyển tìm thức ăn, nước uống hoặc con mồi. *(Chỉ dùng thanh tốc độ `0.5×`–`4×` để minh họa chu kỳ ánh sáng ngày/đêm, không phải tốc độ mô phỏng.)*
4. **Bảng quần thể và tiến hóa**: quay lại bằng nút **`"⬅️ Trở về Simulation"`** để xem số lượng con mồi/săn mồi trực tiếp (`Hệ Sinh Thái`), `MAP-Elites` (và tùy chọn `Start Evolution`) cùng `Genotype Lineage Graph`.
5. **Thế giới thí nghiệm**: mở `SEL2-P selected` từ mục **`Experiment world:`** để xem trực quan điều kiện ban đầu của một manifest đã đăng ký (`16` hồ, `100` con mồi sáng lập), đồng thời giải thích rằng **tái lập tất định khớp từng bit trên cùng họ hệ điều hành** chạy ở chế độ headless bằng `anima-lab` chứ không phải trong trình xem tương tác.
6. **Thu thập ý kiến** (§7).

## 6. Cài lên máy người bạn — Có thể, kèm điều kiện

Có thể cài trên **Windows** (`x64`) và **macOS** chưa ký (`arm64`, do `.github/workflows/release-build.yml` build theo `QD-M4`), kèm các lưu ý sau:

- **Bộ cài chưa ký số** (quyết định ký số `QD-M8` vẫn để tới trước `v1.0.0`). Trên Windows, Microsoft Defender SmartScreen sẽ hiện `"Windows protected your PC"` → bấm **`"More info"`** → **`"Run anyway"`**. Trên macOS, Gatekeeper chặn app chưa xác minh → **Control-click `Anima-Engine.app` → Open → Open** (hoặc **System Settings → Privacy & Security → Open Anyway**; xem [`INSTALL.md`](INSTALL.md)). Một số phần mềm diệt virus bên thứ ba có thể cách ly tệp chưa ký.
- **Mốc phần cứng đã đo và GPU tích hợp:** Trên Dell Vostro 15 3530 (`i7-1355U`, `16 GB` RAM, `Intel Iris Xe`, mức `Thấp`, `1.000` sinh vật), bản trunk v1 (`B0`, `88b595a3`) đạt median **`21,51 FPS`** (`p5` `7,81 FPS`, đỉnh `20` draw calls, khựng `1,8–2,1 s` — dưới ngưỡng `30 FPS` ở mức `1.000` sinh vật), với một tiến trình `msedgewebview2.exe` lên tới `4,35–4,65 GB` ([`2026-11-26-wv2-6-iris-xe-runbook.md`](../ai/planning/2026-11-26-wv2-6-iris-xe-runbook.md)). Khuyến nghị máy dùng GPU tích hợp chọn mức **`"Thấp"`** (`Low`), giữ trống `>= 5 GB` RAM (đóng Chrome/IDE), cắm điện AC ở chế độ **`Balanced`** trở lên, chỉ định GPU đúng trong **Settings → System → Display → Graphics** trên máy hai GPU, và dùng `ANIMA_FOUNDING_POPULATION=100` (`QD-SCALE-TRIAL`).
- **Điều kiện trên Windows 10:** Cần **Microsoft Edge WebView2 Runtime** (có sẵn trên Windows 11; xem [`INSTALL.md`](INSTALL.md)).
- **Không có tự cập nhật hay gửi báo lỗi tự động:** Mọi báo lỗi và báo cáo hiệu năng `F3` phải gửi lại thủ công.

Khi **Bước 1 và Bước 2 đã đạt**, chia sẻ artifact từ workflow **GitHub Actions `Release Build`** đã kiểm tra (hoặc bộ cài `v0.9.0-rc.1` / `v0.9.0` theo [`INSTALL.md`](INSTALL.md) và [`RELEASE_CHECKLIST.md`](RELEASE_CHECKLIST.md) — không phát hành ra ngoài các bản build nội bộ `QD-TRIAL-V3` ghép tile cục bộ trước khi merge), kèm commit SHA, mã SHA-256 của bộ cài và bốn dòng hướng dẫn ngắn:

1. Cắm nguồn AC (chế độ `Balanced` trên Windows), đóng ứng dụng nặng (`>= 5 GB` RAM trống), rồi chạy bộ cài (`~28,8 MB` NSIS đo trên bản trunk v1 `B0`, `88b595a3`). Bỏ qua SmartScreen (`More info` → `Run anyway`) hoặc Gatekeeper trên macOS (`Control-click` → `Open`).
2. Mở **Anima-Engine**, đợi nút **`"Bắt đầu mô phỏng"`** sáng lên, bấm nó, rồi bấm **`"🏞️ Landscape Showcase"`**.
3. Trên GPU tích hợp (hoặc nếu thấy chậm), chọn mức đồ họa **`"Thấp"`** (`Low`) thay vì để **`"Tự động"`**.
4. Nếu có lỗi hoặc giật chậm, bấm **`F3`** → **`Record 60s`** (nếu còn thao tác được), chụp màn hình, kiểm tra Task Manager sau khi đóng app và gửi lại toàn bộ.

Nhấp đúp mở app đã cài sẽ mặc định chạy với `10` cá thể sáng lập trừ khi đặt biến môi trường `ANIMA_FOUNDING_POPULATION`. Muốn khởi tạo `100`–`200` con, hướng dẫn chạy từ PowerShell như §2 cho tới khi có ô nhập số lượng trong app.

## 7. Ý kiến và bằng chứng phiên `MP-5.1` cần thu thập

Với buổi thử nhanh lẫn phiên người dùng ngoài `MP-5.1` chính thức ([`RELEASE_CHECKLIST.md` §5.1](RELEASE_CHECKLIST.md#51-mp-51-external-user-session-protocol)), quan sát mà không can thiệp quá sớm và ghi lại:

- **Chỗ người dùng dừng lại hoặc lúng túng** (bộ cài, SmartScreen/Gatekeeper, WebView2, chờ `"Bắt đầu mô phỏng"`, nhầm camera/tốc độ, tụt FPS, văng app).
- **Câu hỏi nguyên văn** của họ (thuật ngữ, nút điều khiển, nhãn bộ gen/trang trí, bước cài đặt).
- **Thông tin máy và lượt chạy:** Phiên bản HĐH, CPU, GPU (và cột GPU engine trong Task Manager trên máy hai GPU), chế độ điện Windows, RAM trống trước khi mở, commit SHA bộ cài, `ANIMA_FOUNDING_POPULATION`, mức `GPU` đã chọn, `PerfReportJson` từ `F3` (median/`p5` FPS, đỉnh draw calls) và mức RAM trong Task Manager (`anima-engine.exe` + `msedgewebview2.exe`).
- **Câu hỏi sản phẩm:**
  - Điều gì làm bạn thấy thú vị nhất? Điều gì khó hiểu nhất?
  - Bạn có muốn tự đặt điều kiện cho một thế giới (thiếu thức ăn, mật độ kẻ săn mồi, đảo nhỏ) rồi xem chuyện gì xảy ra không?
  - Bản đồ và sinh vật trông thế nào: đẹp, thô hay khó nhìn?
  - Ứng dụng có chạy mượt trên máy của bạn không?

## 8. Sau buổi thử

- Xác nhận không còn tiến trình `anima-engine.exe` nào sót lại trong Task Manager.
- Báo lead mở lại agent build trên Windows nếu đã tạm dừng.
- Gửi lead `trial-log.txt`, ảnh chụp màn hình, báo cáo JSON `F3` và ý kiến của người bạn. Với phiên chính thức `MP-5.1` / `MP-5.3`, commit ghi chép đã ẩn danh (không PII hay bí mật) vào `docs/ai/deployment/`.
- Có thể xóa worktree thử tạm: `git worktree remove D:\teamwork_projects\anima-trial`.
