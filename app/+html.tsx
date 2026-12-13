import { ScrollViewStyleReset } from 'expo-router/html';
import { type PropsWithChildren } from 'react';
import { GA_MEASUREMENT_ID } from '../utils/analyticsConfig';

// This file is web-only and used to configure the root HTML for every
// web page during static rendering.
// The contents of this function will be rendered in global scope, so use
// <script> tags to define global variables.
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="ja">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <meta property="og:site_name" content="OpenRoutes" />
        <meta name="theme-color" content="#00BA63" />
        <script
          dangerouslySetInnerHTML={{
            __html: `(() => { const path = window.location.pathname.replace(/\\/+$/, '') || '/'; const locales = { '/': 'ja', '/en': 'en', '/zh': 'zh-CN' }; if (locales[path]) document.documentElement.lang = locales[path]; })();`,
          }}
        />

        {GA_MEASUREMENT_ID ? (
          <>
            <script
              async
              src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`}
            />
            <script
              dangerouslySetInnerHTML={{
                __html: `window.dataLayer=window.dataLayer||[];window.gtag=function(){window.dataLayer.push(arguments);};window.gtag('js',new Date());window.gtag('config',${JSON.stringify(GA_MEASUREMENT_ID)},{send_page_view:false});`,
              }}
            />
          </>
        ) : null}

        {/*
          This link tag is essential for iOS PWA icons.
          We use /openroutes/ because of the basePath in app.json.
        */}
        <link rel="apple-touch-icon" href="/openroutes/apple-touch-icon.png" />
        <link rel="manifest" href="/openroutes/manifest.json" />

        {/*
          Disable body scrolling on web. This makes ScrollView components work closer to how they do on native.
          However, body scrolling is often nice to have for mobile web. If you want to enable it, remove this line.
        */}
        <ScrollViewStyleReset />

        <style dangerouslySetInnerHTML={{ __html: `html, body { min-height: 100%; background-color: transparent; }` }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
