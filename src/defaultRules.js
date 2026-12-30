// Bộ quy tắc phân loại mẫu ban đầu (bạn có thể tự Sửa hoặc Xóa bất kỳ dòng nào trong mục Quy tắc)
export const DEFAULT_STATEMENT_RULES = [
  { ruleKey: 'kw:familymart', label: 'FamilyMart', category: 'Ăn uống', type: 'expense' },
  { ruleKey: 'kw:cheers', label: 'Cheers', category: 'Ăn uống', type: 'expense' },
  { ruleKey: 'kw:wincommerce', label: 'WinMart', category: 'Ăn uống', type: 'expense' },
  { ruleKey: 'kw:circle k', label: 'Circle K', category: 'Ăn uống', type: 'expense' },
  { ruleKey: 'kw:highlands', label: 'Highlands Coffee', category: 'Ăn uống', type: 'expense' },
  { ruleKey: 'kw:com binh dan', label: 'Cơm bình dân', category: 'Ăn uống', type: 'expense' },
  { ruleKey: 'kw:tra tac', label: 'Trà tắc', category: 'Ăn uống', type: 'expense' },
  { ruleKey: 'kw:google one', label: 'Google One', category: 'Học tập', type: 'expense' },
  { ruleKey: 'kw:anthropic', label: 'Anthropic Claude', category: 'Học tập', type: 'expense' },
  { ruleKey: 'kw:dai hoc fpt', label: 'Đại học FPT', category: 'Học tập', type: 'expense' },
  { ruleKey: 'kw:grab', label: 'Grab', category: 'Di chuyển', type: 'expense' },
  { ruleKey: 'kw:shopee', label: 'Shopee', category: 'Mua sắm', type: 'expense' },
  { ruleKey: 'kw:phi thuong nien', label: 'Phí thường niên thẻ', category: 'Nhà cửa & Hóa đơn', type: 'expense' },
  { ruleKey: 'kw:phi rut tien mat', label: 'Phí rút ATM', category: 'Nhà cửa & Hóa đơn', type: 'expense' },
  { ruleKey: 'kw:rut tien mat tai atm', label: 'Rút tiền mặt ATM', category: 'Khác', type: 'expense' },
  { ruleKey: 'kw:tra lai tai khoan', label: 'Lãi tài khoản ngân hàng', category: 'Khác', type: 'income' },
];
