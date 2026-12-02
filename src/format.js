const vnd = new Intl.NumberFormat('vi-VN');

export function formatPrice(n) {
  if (n === null || n === undefined || n === '') return '';
  return `${vnd.format(n)}₫`;
}

const dateFmt = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});

export function formatDate(iso) {
  if (!iso) return '';
  return dateFmt.format(new Date(iso));
}
