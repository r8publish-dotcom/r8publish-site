# r8publish.com

เว็บร้านอาแปะหน้าปากซอย (R8-publish)

- `index.html` หน้าแรก (เปลี่ยนโหมดหน้าร้านที่ตัวแปร `MODE`: preorder / regular / closed)
- `preorder/` หน้าร้านพรีออเดอร์
- `check/` หน้าเช็กออเดอร์ (สร้างใหม่ทุกเช้า)
- `Mochi/` หน้าฟังเสียงพากย์ หนังสือคอลแลปเอิ้น (สติกเกอร์ NFC ชี้มาที่ r8publish.com/Mochi/) แก้รายการเสียงที่ `TRACKS` ด้านบนสคริปต์ ไฟล์เสียงอยู่ `Mochi/audio/` · `/mochi` พาไปหน้าเดียวกัน (ดู `_redirects`)
- `src/worker.js` worker ของ /Mochi/ และ /api/mochi/ (ลิงก์ส่วนตัว นับครั้ง ล็อกไฟล์เสียง) เก็บข้อมูลใน Durable Object `MochiStore`
- `admin/mochi/` หลังบ้านสร้าง/ปิดลิงก์ฟังเสียง ใช้รหัสจาก secret `MOCHI_ADMIN` (ตั้งใน Cloudflare: Workers & Pages > r8publish-site > Settings > Variables and Secrets) ไม่เก็บรหัสใน repo
- ไฟล์เสียงใน `Mochi/audio/` เปิดตรงไม่ได้ ต้องมีบัตรผ่านจากหน้าฟังเสียงเท่านั้น
