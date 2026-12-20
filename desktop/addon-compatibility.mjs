export function assessAddon(manifest, name = '') {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return { status: 'unknown', reason: 'Không đọc được thông tin tương thích.' };
  const permissions = [...(Array.isArray(manifest.permissions) ? manifest.permissions : []), ...(Array.isArray(manifest.optional_permissions) ? manifest.optional_permissions : [])];
  if (/^IDM Integration Module$/i.test(name.trim()) && manifest.version === '6.42.64') return { status: 'risk', reason: 'Phiên bản này đã gây màn hình đen khi thử riêng với YouTube trên WebAppEz.' };
  if (manifest.chrome_url_overrides && typeof manifest.chrome_url_overrides === 'object') return { status: 'risk', reason: 'Addon thay thế trang trình duyệt; trang nội bộ như tab mới có thể không hoạt động trong app.' };
  if (manifest.devtools_page || manifest.side_panel || manifest.chrome_settings_overrides) return { status: 'risk', reason: 'Addon cần giao diện hoặc cài đặt của trình duyệt; một số chức năng có thể không hoạt động trong app.' };
  if (permissions.includes('nativeMessaging')) return { status: 'risk', reason: 'Addon cần kết nối phần mềm bên ngoài; kết nối này có thể không hoạt động trong WebView2.' };
  return { status: 'unknown', reason: 'Chưa kiểm tra hoạt động; đọc manifest không bảo đảm addon tương thích.' };
}
