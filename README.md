# Buýt TP.HCM

Bản đồ tương tác tra cứu tuyến, điểm dừng, địa bàn, sản lượng vé và 30 trục đường của TP.HCM. Mỗi tuyến có một màu riêng. Di chuột lên một dòng để làm nổi tuyến trên bản đồ, chọn dòng để xem chi tiết. Dùng **Khoanh vùng** để vẽ, sửa hoặc xóa một vùng. Nút tải xuống xuất Excel hoặc GeoJSON theo phạm vi.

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

Để chạy kiểm thử giao diện, cài Playwright cho Python và Chrome. Đặt biến môi trường `TEST_URL` trỏ tới địa chỉ đang chạy rồi chạy `python checks/check.py`.
