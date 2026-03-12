import "./globals.css";

export const metadata = {
  title: "教会敬拜投影系统",
  description: "适用于小型教会的轻量化敬拜投影与遥控系统。"
};

export default function RootLayout({ children }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
