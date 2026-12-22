# Buýt TP.HCM

Bản đồ tương tác tra cứu tuyến, điểm dừng, địa bàn, sản lượng vé và 30 trục đường của TP.HCM. Mỗi tuyến có một màu riêng. Di chuột lên một dòng để làm nổi tuyến trên bản đồ, chọn dòng để xem chi tiết. Dùng **Khoanh vùng** để vẽ, sửa hoặc xóa một vùng. Nút tải xuống xuất Excel hoặc GeoJSON theo phạm vi.

## Trạm, ga và bến xe

Trong **Toàn mạng**, chọn **Trạm** và mở bộ lọc **Tất cả** để xem riêng từng loại. Trạm buýt có biểu tượng xe màu xanh ngọc, ga metro có chữ M màu xanh lam, bến xe có hình xe buýt dưới mái che màu cam và bến buýt sông có hình tàu. Khi thu nhỏ bản đồ, các điểm gần nhau được gom nhóm. Trên lớp tuyến tổng quan, bản đồ ưu tiên ga metro và bến xe có từ 7 tuyến phục vụ.

## Cách đọc bản đồ

**Gộp tuyến** là chế độ mặc định ở mọi mức thu phóng. Các tuyến buýt dùng chung một nét xanh. Bật **Lớp bản đồ → Nhãn mã tuyến** để hiện mã trên đường đi. Nhãn được ẩn mặc định và tự tránh nhau khi thu nhỏ. Metro có màu xanh lam và buýt sông có màu tím.

Đường đã chọn trong tìm kiếm hay bảng trục đường được viền vàng và ghi tên. Bấm vào đoạn đường có nhiều tuyến để xem danh sách bên phải. Rê chuột lên tên một tuyến để làm nổi tuyến đó. Bấm biểu tượng ghim cạnh tên để giữ tuyến nổi bật khi xem bản đồ và bấm lại để bỏ ghim. Chọn một dòng để xem riêng lộ trình và các trạm của lượt chạy qua đoạn đã bấm. Nút **Quay lại** mở lại danh sách ở đúng vị trí trên bản đồ. Đoạn có một tuyến sẽ mở trực tiếp tuyến đó.

Trong trình đơn **Gộp tuyến** ở góc trên bên phải, chọn **Tách song song** khi cần so sánh các tuyến bằng màu riêng, hoặc **Một màu** để xem toàn mạng cùng màu. Khi xem một tuyến buýt, có thể bật **Hiện các tuyến khác** hoặc tắt **Bám tim đường** trong **Lớp bản đồ** để đối chiếu. Cự ly, phân tích vùng, đường đi bộ và các tệp xuất giữ nguyên hình học gốc.

## Tìm đường và đánh giá khu vực

Gõ tên có hoặc không dấu. Các thẻ Tất cả, Đường, Trạm, Tuyến, Địa bàn, Vé, Trường học, Chung cư và Khu dân cư lọc trước khi giới hạn số gợi ý. Ví dụ, tìm **Hoàng Diệu** rồi chọn **Đường** để phân biệt các đường trùng tên. Tên phường, xã trong danh mục đường bổ sung là địa bàn đại diện ở gần giữa đoạn. Đường có thể đi qua nhiều địa bàn.

Tab **Trục đường** vẫn liệt kê 30 trục đã tổng hợp. Nhập từ hai ký tự để tra thêm danh mục 38.608 đường hoặc cụm đoạn cùng tên. Các đoạn cách nhau tối đa 45 m có thể được ghép. Kết quả ước tính cho danh mục bổ sung dựa trên các đoạn lộ trình xe buýt dài tối đa 15 m, đối chiếu hướng và khoảng cách đến tim đường trong 20 m. Chỉ xét hướng lệch dưới khoảng 23 độ, kể cả chiều ngược lại. Mỗi đoạn được gán cho tối đa một đường. Ngưỡng chiều dài cộng theo tuyến là 55% chiều dài đường, tối thiểu 18 m và tối đa 45 m. Vị trí vé được xét trong 25 m, trạm còn phải có tuyến chạy dọc đường. Kiểm tra thêm khi đường song hành, trùng tên, khác cao độ hoặc thiếu hình học. Các tuyến đã tổng hợp cho 30 trục chính được giữ nguyên.

Bật từng lớp ở **Lớp bản đồ** hoặc bấm vào chỉ tiêu trong **Tiềm năng khu vực**. Các lớp bổ sung mặc định tắt. Khi vẽ hay sửa vùng, trình duyệt tự tính cả bốn chỉ tiêu, kể cả khi không bật lớp. Có thể sao chép nhận xét hoặc xuất Excel và GeoJSON. Thống kê riêng xe buýt loại trừ metro và buýt sông. Vùng chưa có tuyến đi qua vẫn có thể tiếp cận trạm ở ngoài ranh. Xem cột **Trên 500 m** và mở **Tính cả trạm ngoài vùng** để xem các trường hợp đi bộ được tới trạm ngoài ranh trong 500 m. Chỉ tiêu dân cư và điểm đến dùng để sàng lọc nơi cần khảo sát thêm, chưa đủ để dự báo sản lượng.

- Danh mục POI hiện có gồm 1.901 điểm chung cư hiện hữu và 6.624 điểm giáo dục, bao gồm các cơ sở mầm non. Mỗi điểm trong ranh được tính một lần theo mã. Số điểm không đại diện cho số căn hộ, học sinh hoặc người đi xe.
- Đất ở lấy từ 904 vùng residential của OpenStreetMap trong ranh thành phố. Cắt theo ranh vẽ, hợp nhất phần chồng lấn rồi tính diện tích theo UTM 48N. Giá trị 0 ha có thể do thiếu dữ liệu đất ở.
- Dân số ước tính năm 2026 lấy từ lưới WorldPop khoảng 100 m trong kho dữ liệu dự án. Phân bổ theo tỷ lệ diện tích giao từng ô, giả định dân cư phân bố đều trong ô. Chỉ tính phần có giá trị, không ngoại suy cho ô thiếu. Phần trăm bao phủ tính trên toàn bộ vùng đã vẽ. Lưới dùng tâm ô để lấy ranh thành phố, lưu theo bước 0,02 người. Ô ngoài ranh, ô thiếu giá trị và ô bằng 0 được phân biệt. Lớp màu biểu diễn mật độ ở các mốc 2.000, 8.000, 20.000 và 40.000 người/km². Độ phủ dữ liệu có thể khác nhau giữa các địa bàn.

## Tiếp cận trạm buýt trong 500 m

- Chỉ lọc điểm xuất phát theo vùng vẽ. Tính trên toàn mạng trước khi cắt vùng, cho phép đường đi ra ngoài ranh và đến trạm bên ngoài. Mỗi điểm chỉ được tính một lần theo đường đi ngắn nhất. Trạm đúng 500 m thuộc nhóm tiếp cận được. Trong nhóm này, cột trạm ngoài vùng trong Excel là tập con có trạm gần nhất ngoài ranh.
- Chỉ xét điểm có tuyến buýt trong bộ tuyến hiện hữu, trạng thái đang khai thác và không phải bãi hậu cần. Loại metro và buýt sông. Bản hiện tại có 5.715 điểm phù hợp, trong đó 5.474 điểm gắn được vào mạng. Tổng số điểm dừng trên thẻ toàn mạng vẫn phản ánh tất cả các loại hình và trạng thái trong dữ liệu.
- Tính Dijkstra đa nguồn trên các cung đảo chiều của 453.451 đoạn mạng đi bộ © OpenStreetMap contributors. Dùng chiều đi bộ, mã nút chung, chiều dài theo UTM 48N, cầu và lối qua đường đã có trong mạng. Hai đường giao nhau trên hình nhưng không chung nút sẽ không nối với nhau. Xét cả trường hợp điểm xuất phát và trạm ở giữa cùng một cạnh.
- Đoạn nối mô hình từ vị trí trạm đến đường đi bộ dài tối đa 50 m, ưu tiên vỉa hè. Điểm trường, chung cư và tâm ô dân số dùng lối nối mặt đất trong 65 m, giới hạn thêm 25 m so với lối nối hợp lệ gần nhất. Cộng cả hai đoạn nối, loại đường nối cắt mặt nước, rào, đường sắt, dải phân cách hoặc trục lớn được ghi nhận. Một số đường địa phương thiếu thông tin vỉa hè được giả định có thể đi bộ. Tọa độ cơ sở có thể khác cổng thực tế.
- Cột **Chưa rõ** tách riêng trường hợp thiếu lối nối, mất liên thông hoặc có trạm chưa gắn mạng có khả năng làm thay đổi kết quả trên 500 m. Khoảng cách thẳng chỉ dùng để loại kết luận chưa chắc chắn. Dân số tính theo phần diện tích ô giao vùng, phân loại theo đường đi bộ từ tâm ô. Các ô thiếu dân số không tham gia tổng. Độ phủ mạng ở biên địa giới và lối đi trong khuôn viên có thể chưa đầy đủ.
- Chạy `python scripts/build_access.py` sau khi thay trạm, mạng đi bộ, lưới dân số hoặc danh mục trường và chung cư. Tệp `public/data/context/walking.bin` lưu chỉ số trạm theo thứ tự gốc trong network.json. Xuất cùng phiên bản các tệp liên quan. Kiểm tra bằng `python scripts/check_access.py` và `node scripts/check_context.mjs` trước khi xây dựng lại trang.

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

Chạy `python scripts/build_context.py` trong môi trường GIS của dự án để tạo danh mục đường, điểm đến, đất ở và dân số từ các tệp cục bộ. Dùng đối số `roads` khi chỉ thay mạng tuyến hoặc đường. Dữ liệu đóng gói sẵn trong `public/data/context`, không cần môi trường GIS trên Cloudflare. Kiểm tra bằng `node scripts/check_context.mjs` và `python checks/check.py` với biến TEST_URL trỏ tới bản chạy thử.

Khi thay `network.json`, `roads.json` hoặc `local.json` trong `public/data`, chạy `python scripts/build_strands.py` với NumPy và Shapely 2 để tạo lại `public/data/strands.json` trước khi build. Bản đồ đối chiếu hướng và khoảng cách với tim đường trong phạm vi 18 m trên đường chính, 8 m trên đường nhỏ. Điểm thiếu đường phù hợp được giữ theo vệt tuyến. Các đỉnh gần nhau trong phạm vi 4 m được ghép để dựng trục chung. Tuyến rẽ được ưu tiên xếp về phía rẽ. Việc căn đường phục vụ hiển thị, có thể nhầm đường song hành hoặc đường ở cao độ khác tại nút giao. Metro và buýt sông được xử lý riêng.

Chạy `python scripts/check_centerlines.py` để kiểm tra trường hợp đường cắt ngang, rẽ, đường song hành và nhánh vào trạm. Chạy `node --experimental-transform-types scripts/check_strands.mjs` để kiểm tra đường đi hai chiều, ghép ô bản đồ, lọc và tách màu.

Để chạy kiểm thử giao diện, cài Playwright cho Python và Chrome. Đặt biến môi trường `TEST_URL` trỏ tới địa chỉ đang chạy rồi chạy `python checks/check.py`.
