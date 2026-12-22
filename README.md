# Buýt TP.HCM

Bản đồ tương tác tra cứu tuyến, điểm dừng, địa bàn, sản lượng vé và 30 trục đường của TP.HCM. Chọn một dòng để định vị trên bản đồ. Dùng **Khoanh vùng** để vẽ, sửa hoặc xóa một vùng. Nút tải xuống xuất Excel hoặc GeoJSON theo phạm vi.

## Dữ liệu và cách tính

- eBMS ngày 20/12/2026 gồm 180 mã tuyến, 336 biến thể và 5.900 điểm dừng sau khi loại MRT1, SWB1. Toàn mạng giữ cả phần tuyến liên tỉnh.
- GoAFC từ 01/10 đến 30/11/2026 gồm 4.420 vị trí. **Lượt vé bình quân/ngày** bằng tổng lượt vé hai chiều trong phạm vi chia cho 61 ngày lịch. Cộng số gốc trước khi chia và chỉ làm tròn khi hiển thị. Tệp xuất giữ giá trị bình quân chưa làm tròn. Không có dữ liệu chi tiết riêng từng ngày.
- Vị trí vé tách riêng với trạm eBMS. Mốc 20 m dùng để tìm vị trí gần nhau. Danh sách trạm gần trục dùng khoảng cách 25 m và điều kiện có tuyến chạy dọc trục. Cần đối chiếu thêm ở nút giao.
- Bản đồ địa giới gồm 168 phường, xã và đặc khu. Độ dài cộng các biến thể trong vùng. Phạm vi vẽ được xử lý ngay trong trình duyệt, diện tích và độ dài tính theo UTM 48N.
- Nền đường, mặt nước và mảng xanh © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. Giao diện sử dụng MapLibre GL JS và Terra Draw.

## Chạy ứng dụng

Dùng Node.js 22.16 trở lên và trình duyệt hỗ trợ WebGL 2.

```sh
npm ci
npm run build
npm run preview
```

Cloudflare phục vụ thư mục `dist` sau khi chạy `npm run build`. Các lớp bản đồ nằm trong `public/data`. Đây là bản dữ liệu lưu theo kỳ, không có lịch kéo dữ liệu hoặc kết nối trực tiếp với eBMS và GoAFC.

Để chạy kiểm thử giao diện, cài Playwright cho Python và Chrome. Đặt biến môi trường `TEST_URL` trỏ tới địa chỉ đang chạy rồi chạy `python checks/check.py`.
