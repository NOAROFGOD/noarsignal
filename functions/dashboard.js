// /dashboard (ลิงก์เก่า) → ส่งไปหน้าสัญญาณ /app/ — ถ้ายังไม่ล็อกอิน middleware จะส่งกลับหน้า Login เอง
export function onRequestGet() {
  return new Response(null, { status: 302, headers: { Location: '/app/', 'Cache-Control': 'no-store' } });
}
