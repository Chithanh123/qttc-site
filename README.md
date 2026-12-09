# QTTC · Tìm hiểu về Quản trị toàn cầu

Website minh họa tương tác về quản trị toàn cầu, xây bằng Node.js thuần (không phụ thuộc gói ngoài),
tích hợp mã truy cập phân tầng, các hoạt động tương tác và bảng quản trị mã.

Cách chạy nhanh:
  node server.js                 Khởi động máy chủ (mặc định http://127.0.0.1:3000)
  node server.js reset-admin     Xoá mật khẩu quản trị để tạo lại ở lần chạy sau
  npm test                       Chạy bộ kiểm thử API (node --test tests/api.test.js)

Biến môi trường:
  PORT=3000                      Cổng lắng nghe (khi đặt PORT trên cloud, HOST tự động là 0.0.0.0)
  HOST=127.0.0.1                 Địa chỉ bind (đặt 0.0.0.0 để mở qua mạng/reverse proxy)
  DATA_DIR=./data                Thư mục lưu db.json (mã mời, phiên, mật khẩu quản trị)
  CONTENT_DIR=./content          Thư mục chứa core.json, critical.json, supplements.json, media.json
  TRUST_PROXY=1                  Bật khi chạy sau reverse proxy HTTPS (Render, Fly, Nginx); trên Railway tự bật, đặt 0 để tắt
  ADMIN_PASSWORD=...             Mật khẩu quản trị khởi tạo nếu DATA_DIR chưa có db.json

---

## Tính năng chính

- **Hai loại mã mời — hai bản nội dung (không thu thập dữ liệu cá nhân):**
  - **Mã mặc định → bản mặc định (`core.json`):** Toàn bộ 14 câu trọng tâm (Câu 1–15, bỏ Câu 4 theo đề lớp), mở đầu, chiến lược, 5 mệnh đề, bảng tra cứu nhanh và 3 phụ lục. Người dùng loại này chỉ thấy bản mặc định: không có banner, nút hay gợi ý nào cho biết bản Critical tồn tại.
  - **Mã Critical → bản Phê phán / Critical (`critical.json`):** Bản phân tích duy vật biện chứng – kinh tế chính trị Mác – Lênin & tư tưởng Hồ Chí Minh (kèm bộ flashcard khái niệm riêng và tư liệu bổ sung). Người có mã Critical vào thẳng bản Critical và có công tắc **Chuyên sâu ⇄ Tiêu chuẩn** trên thanh trên cùng (cùng nút chuyển trong trang) để sang bản mặc định bất cứ lúc nào; lựa chọn được ghi nhớ trên thiết bị đó.
  - Nội dung JSON nằm ngoài `public/`, chỉ trả về qua `/api/content/*` sau khi xác thực cookie `HttpOnly`; nội dung và tư liệu của bản Critical chỉ gửi cho phiên Critical.
  - Muốn đổi một người từ mã mặc định sang Critical: cấp mã Critical, người đó bấm ⏏ (đăng xuất) rồi nhập mã mới tại cùng một màn hình.
- **Tương tác học chủ động:**
  - Đường học đánh số theo từng câu (`step-path`), đồng hồ tự nói 30 giây cho luận điểm, trình tập nói 45 giây từng ý (Speaking Map), câu hỏi phụ phản biện mở/đóng.
  - **148 câu trắc nghiệm** (78 câu bản mặc định + 70 câu bản Phê phán), **dòng thời gian tương tác**, **thẻ số liệu**, **28 flashcard khái niệm bản Phê phán**, **bài tập che từ khóa (cloze)**, **13 bộ trò chơi nối cặp**, **phòng thi thử 3–5 phút** và đánh dấu tiến độ 14 câu.
  - **44 video YouTube** (`youtube-nocookie.com`) và **19 ảnh Wikimedia Commons** (CC BY / CC BY-SA / Public Domain) gắn đúng ngữ cảnh từng câu.
- **Trang quản trị `/admin`:**
  - Tạo mã mời ngẫu nhiên (`QTTC-XXXX-XXXX`) hoặc tự chọn, giới hạn số lượt kích hoạt (`maxUses`), số thiết bị song song (`maxSessions`), thời hạn phiên (`sessionDays`) và hạn mã (`expiresInDays`).
  - Lọc, thu hồi tức thì, cộng thêm lượt, bỏ giới hạn, xoá mã, huỷ toàn bộ phiên người học, đổi mật khẩu và xuất CSV (`UTF-8 BOM`).

### Gợi ý cấp mã

| Tình huống | Loại mã | Lượt kích hoạt | Thiết bị song song |
|---|---|---|---|
| Cả lớp dùng chung một mã | Mặc định | sĩ số + vài lượt dự phòng | bằng hoặc lớn hơn số lượt |
| Nhóm nhỏ xem bản phân tích chuyên sâu | Critical | số người được cấp | số người được cấp |
| Cho thử trước khi phát rộng | Mặc định | số người thử | 1 mỗi người |

Mỗi lần nhập mã đúng tính một lượt. Máy chủ chỉ lưu mã, số lượt và phiên (ngày tạo, ngày hết hạn) — không tên, email hay địa chỉ.

## Chạy trên máy cá nhân

Yêu cầu: **Node.js >= 18** (không cần `npm install`).

```bash
npm start
# hoặc đặt sẵn mật khẩu quản trị ở lần chạy đầu:
# PowerShell: $env:ADMIN_PASSWORD="mat-khau-manh"; npm start
# Bash:       ADMIN_PASSWORD="mat-khau-manh" npm start
```

Mở:
- Trang học: `http://127.0.0.1:3000/`
- Trang quản trị: `http://127.0.0.1:3000/admin`

Nếu chưa đặt `ADMIN_PASSWORD` và chưa có `data/db.json`, lần chạy đầu sẽ tự sinh mật khẩu ngẫu nhiên và in ra terminal đúng 1 lần.

## Đẩy code lên GitHub

Thư mục `data/` đã được đưa vào `.gitignore` để không lộ mật khẩu quản trị hay mã mời thử nghiệm lên GitHub.

```bash
git status
# Nếu muốn đưa các thay đổi mới nhất vào commit:
git add .
git commit -m "Finalize QTTC study site"

# Tạo repo trống trên GitHub (ví dụ: https://github.com/<user>/qttc-site.git), sau đó:
git branch -M main
git remote add origin https://github.com/<user>/qttc-site.git
git push -u origin main
```

## Triển khai (Deploy) lên Internet

> [!IMPORTANT]
> Ứng dụng lưu mã mời và phiên trong `DATA_DIR/db.json`. Khi triển khai lên Railway, hãy **gắn Persistent Volume vào chính service** và đặt mount path là `/data` (hoặc để ứng dụng dùng đường dẫn Railway cung cấp tự động). Railway tạo `RAILWAY_VOLUME_MOUNT_PATH` khi Volume được gắn; ứng dụng ưu tiên đường dẫn này. Nếu không có Volume, dữ liệu trong container có thể mất khi khởi động lại hoặc triển khai bản mới. Database cũng giữ một bản `.bak` và từ chối khởi động nếu cả bản chính lẫn bản sao đều hỏng, thay vì âm thầm khởi tạo trắng.

### Lựa chọn 1: Railway / Render (kết nối trực tiếp GitHub)
1. Tạo Web Service từ repo GitHub `qttc-site` và gắn một Persistent Volume vào service tại `/data`.
2. Build command: *(để trống hoặc `npm test`)* · Start command: `npm start`.
3. Gắn Volume/Disk vào `/data` và cấu hình biến môi trường:
   - `DATA_DIR=/data` (tuỳ chọn; đường dẫn Volume do Railway cung cấp được ưu tiên)
   - `HOST=0.0.0.0`
   - `TRUST_PROXY=1` (Railway: không cần, máy chủ tự nhận diện)
   - `ADMIN_PASSWORD=<mật khẩu quản trị của bạn>`
4. Health check path: `/api/health`.
5. Railway: mở **Deploy Logs** sau lần triển khai đầu. Dòng `Railway: Volume tại /data` nghĩa là mã và phiên được giữ qua các lần triển khai; dòng `Railway: CHƯA gắn Volume` nghĩa là dữ liệu sẽ mất ở lần triển khai sau. Dòng `Proxy: tin cậy header của Railway` nghĩa là giới hạn nhập sai được tính theo từng người học thay vì cả lớp chung một hạn mức, và cookie phiên có cờ `Secure`.

### Lựa chọn 2: Docker / Fly.io / VPS
Project có sẵn `Dockerfile`. Trên VPS (Ubuntu + Caddy/Nginx):
1. `git clone` repo về máy chủ, chạy `node server.js` bằng `systemd` hoặc `pm2` với `HOST=127.0.0.1 PORT=3000 TRUST_PROXY=1 ADMIN_PASSWORD=...`.
2. Cấu hình Nginx hoặc Caddy reverse proxy HTTPS trỏ về `127.0.0.1:3000` (Caddy tự cấp SSL Let's Encrypt chỉ với `reverse_proxy 127.0.0.1:3000`).

## Xây lại nội dung từ file `.docx` (tuỳ chọn)

```bash
python -I -X utf8 tools/build_content.py <default.docx> <critical.docx> content
python -I -X utf8 tools/merge_supp.py
```
