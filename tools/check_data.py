"""ดึงข้อมูลออเดอร์ (เข้ารหัสแล้ว) ออกจากหน้า preorder-check.html ที่ gen.js สร้าง ให้เป็น data.json
ใช้: python3 tools/check_data.py <preorder-check.html> <data.json>
หน้า /check/ บนเว็บโหลดไฟล์นี้จากแบรนช์ check-data (check/data.json)"""
import sys,re,json
src,dst=sys.argv[1],sys.argv[2]
h=open(src,encoding='utf-8').read()
m=re.search(r'const DATA=(\[.*?\]);\n',h,re.S)
if not m: sys.exit('ไม่เจอ const DATA ในไฟล์')
rows=json.loads(m.group(1))
u=re.search(r'ข้อมูลอัปเดตล่าสุด\s*([^·<]+?)\s*·',h)
if not u: sys.exit('ไม่เจอเวลาอัปเดตในไฟล์')
for r in rows:
    if not(isinstance(r,list) and len(r)==4 and all(isinstance(x,str) for x in r)): sys.exit('รูปแบบแถวข้อมูลไม่ถูกต้อง')
json.dump({"updated":u.group(1),"rows":rows},open(dst,'w',encoding='utf-8'),ensure_ascii=False,separators=(',',':'))
print('rows',len(rows),'updated',u.group(1))
