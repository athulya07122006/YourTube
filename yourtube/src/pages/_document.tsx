import { Html, Head, Main, NextScript } from "next/document";

export default function Document() {
  return (
    <Html lang="en" suppressHydrationWarning>
      <Head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var pref = localStorage.getItem('yourtube_theme_pref') || 'auto';
                  var isDark = true;
                  if (pref === 'light') {
                    isDark = false;
                  } else if (pref === 'dark') {
                    isDark = true;
                  } else {
                    // Auto mode: evaluate Asia/Kolkata (IST) time
                    // 10:00 AM (inclusive) to 12:00 PM (exclusive) is Light; all other times Dark
                    var now = new Date();
                    var utc = now.getTime() + (now.getTimezoneOffset() * 60000);
                    var ist = new Date(utc + (3600000 * 5.5));
                    var h = ist.getHours();
                    isDark = !(h >= 10 && h < 12);
                  }
                  if (isDark) {
                    document.documentElement.classList.add('dark');
                  } else {
                    document.documentElement.classList.remove('dark');
                  }
                } catch (e) {}
              })();
            `,
          }}
        />
      </Head>
      <body className="antialiased">
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
