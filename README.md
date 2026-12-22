# Buýt TP.HCM

Bản đồ tương tác tra cứu tuyến, điểm dừng, địa bàn, sản lượng vé và 30 trục đường của TP.HCM. Mỗi tuyến có một màu riêng. Di chuột lên một dòng để làm nổi tuyến trên bản đồ, chọn dòng để xem chi tiết. Dùng **Khoanh vùng** để vẽ, sửa hoặc xóa một vùng. Nút tải xuống xuất Excel hoặc GeoJSON theo phạm vi.

## Trạm, ga và bến xe

Trong **Toàn mạng**, chọn **Trạm** và mở bộ lọc **Tất cả** để xem riêng từng loại. Trạm buýt có biểu tượng xe màu xanh ngọc, ga metro có chữ M màu xanh lam, bến xe có hình xe buýt dưới mái che màu cam và bến buýt sông có hình tàu. Khi thu nhỏ bản đồ, các điểm gần nhau được gom nhóm. Trên lớp tuyến tổng quan, bản đồ ưu tiên ga metro và bến xe có từ 7 tuyến phục vụ.

## Cách đọc bản đồ

**Gộp tuyến** là chế độ mặc định ở mọi mức thu phóng. Nét xanh mảnh biểu thị đoạn có một hoặc hai tuyến buýt, nét đậm biểu thị đoạn có từ ba tuyến cùng đi qua. Số tuyến tính theo các tuyến đang hiển thị. Metro có màu xanh lam và buýt sông có màu tím.

Bấm vào đoạn đường có nhiều tuyến để xem danh sách bên phải. Chọn một dòng để xem riêng lộ trình và các trạm của lượt chạy qua đoạn đã bấm. Nút **Quay lại** mở lại danh sách ở đúng vị trí trên bản đồ. Đoạn có một tuyến sẽ mở trực tiếp tuyến đó.

Trong trình đơn **Gộp tuyến** ở góc trên bên phải, chọn **Tách song song** khi cần so sánh các tuyến bằng màu riêng, hoặc **Một màu** để xem toàn mạng cùng màu. Khi xem một tuyến buýt, có thể bật **Hiện các tuyến khác** hoặc tắt **Bám tim đường** trong **Lớp bản đồ** để đối chiếu. Cự ly, phân tích vùng, đường đi bộ và các tệp xuất giữ nguyên hình học gốc.

## Metro và Buýt

Mở [Metro và Buýt](https://bandoxebusv2.pages.dev/#metro) và chọn một trong 14 ga Metro số 1 trên bản đồ hoặc trong bảng. Chọn 300 m, 500 m, 800 m hoặc 1 km. Chọn trạm để xem lối ra, đường đi bộ và các tuyến dừng tại trạm. Trong danh sách tuyến, chọn khoảng cách để xem đường đến trạm gần nhất.

- Ở mức mặc định 500 m, có 103 trạm và 80 tuyến buýt. Mỗi trạm và mỗi tuyến chỉ tính một lần trong tổng toàn tuyến metro. Một trạm có thể xuất hiện ở nhiều ga.
- Quãng đường ước tính từ lối ra ga đến trạm theo mạng đi bộ có hướng. Thuật toán Dijkstra tìm đường ngắn nhất từ các lối ra đã xác định, tính cả cầu bộ hành, cầu thang và đoạn nối hai đầu. Thời gian chờ và di chuyển bên trong ga chưa được tính.
- Đoạn nối từ lối ra đến mạng đi bộ dài tối đa 15 m, từ trạm đến mạng tối đa 35 m. Loại đoạn nối cắt rào, dải phân cách, đường trục đã đánh dấu, đường ray mặt đất hoặc mặt nước. Loại kết quả nếu tổng chiều dài các đoạn nối chiếm từ một nửa quãng đường trở lên.
- Có đường đi đến trạm ở 13 ga. Ga Phước Long còn thiếu đoạn kết nối, nên chưa xác định được khoảng cách. Dữ liệu đường đi và lối ra có thể thiếu và chưa được kiểm tra toàn bộ ngoài thực địa.

## Dữ liệu và cách tính

- Ngày 20/12/2026, toàn mạng có 182 mã. Tuyến 08 và lượt tăng cường 08 TC được tính chung nên bản đồ hiển thị 181 tuyến, gồm 179 tuyến xe buýt, 1 tuyến metro và 1 tuyến buýt sông. Tổng cộng có 340 lộ trình và 5.918 điểm dừng, bao gồm các đoạn liên tỉnh.
- Dữ liệu vé từ 01/10 đến 30/11/2026 gồm 4.420 vị trí. **Lượt vé bình quân/ngày** bằng tổng lượt vé hai chiều trong phạm vi chia cho 61 ngày lịch. Cộng số gốc trước khi chia và chỉ làm tròn khi hiển thị. Tệp xuất giữ giá trị bình quân chưa làm tròn. Không có dữ liệu chi tiết riêng từng ngày.
- Vị trí ghi nhận vé và điểm dừng được thống kê riêng. Mốc 20 m dùng để tìm vị trí gần nhau. Danh sách trạm gần trục dùng khoảng cách 25 m và điều kiện có tuyến chạy dọc trục. Cần đối chiếu thêm ở nút giao.
- Bản đồ địa giới gồm 168 phường, xã và đặc khu. Độ dài cộng các biến thể trong vùng. Phạm vi vẽ được xử lý ngay trong trình duyệt, diện tích và độ dài tính theo UTM 48N.
- Nền đường, mặt nước và mảng xanh © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. Giao diện sử dụng MapLibre GL JS và Terra Draw.

## Chạy ứng dụng

Dùng Node.js 22.16 trở lên và trình duyệt hỗ trợ WebGL 2.

```sh
npm ci
npm run build
npm run preview
```

Cloudflare phục vụ thư mục `dist` sau khi chạy `npm run build`. Các lớp bản đồ nằm trong `public/data`. Dữ liệu lưu theo kỳ và chưa tự động cập nhật.

Khi thay `network.json`, `roads.json` hoặc `local.json` trong `public/data`, chạy `python scripts/build_strands.py` với NumPy và Shapely 2 để tạo lại `public/data/strands.json` trước khi build. Bản đồ đối chiếu hướng và khoảng cách với tim đường trong phạm vi 18 m trên đường chính, 8 m trên đường nhỏ. Điểm thiếu đường phù hợp được giữ theo vệt tuyến. Các đỉnh gần nhau trong phạm vi 4 m được ghép để dựng trục chung. Tuyến rẽ được ưu tiên xếp về phía rẽ. Việc căn đường phục vụ hiển thị, có thể nhầm đường song hành hoặc đường ở cao độ khác tại nút giao. Metro và buýt sông được xử lý riêng.

Chạy `python scripts/check_centerlines.py` để kiểm tra trường hợp đường cắt ngang, rẽ, đường song hành và nhánh vào trạm. Chạy `node --experimental-transform-types scripts/check_strands.mjs` để kiểm tra đường đi hai chiều, ghép ô bản đồ, lọc và tách màu.

Để chạy kiểm thử giao diện, cài Playwright cho Python và Chrome. Đặt biến môi trường `TEST_URL` trỏ tới địa chỉ đang chạy rồi chạy `python checks/check.py`.
