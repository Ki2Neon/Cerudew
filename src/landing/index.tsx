import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowRight, ArrowUp, ArrowUpRight, Download, Menu, X } from "lucide-react";
import { Showcase } from "./Showcase";
import { Features } from "./Features";
import { Media } from "./Media";
import "./landing.css";
import "./responsive.css";

const project = "https://github.com/Ki2Neon/Cerudew";
const guide = "./help.html?lang=ja";
const editor = "./editor.html";
const LiveDemo = lazy(() => import("./LiveDemo"));

function Brand() {
  return <a className="brand" href="#top" aria-label="Cerudew トップ">
    <img src={`${import.meta.env.BASE_URL}cerudew.png`} width="42" height="42" alt="" />Cerudew
  </a>;
}

function Header() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const navigation = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) navigation.current?.querySelector("a")?.focus({ preventScroll: true });
  }, [open]);
  return <header className="site-header" onKeyDown={event => {
    if (open && event.key === "Escape") { setOpen(false); toggle.current?.focus(); }
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <div className="header-inner">
      <Brand />
      <nav ref={navigation} aria-label="メインメニュー" id="main-nav" data-open={open} onClick={() => setOpen(false)}>
        <a href="#features">機能紹介</a>
        <a href="#demo">ライブデモ</a>
        <a href="#download">ダウンロード</a>
        <a href={guide} target="_blank" rel="noopener">ヘルプ<ArrowUpRight /></a>
      </nav>
      <div className="header-actions">
        <a className="github" href={project} target="_blank" rel="noopener">GitHub<ArrowUpRight /></a>
        <a className="button button-small" href={editor}>Web版を開く<ArrowUpRight /></a>
        <button ref={toggle} className="icon-button nav-toggle" aria-expanded={open} aria-controls="main-nav"
          aria-label={open ? "メニューを閉じる" : "メニューを開く"} onClick={() => setOpen(!open)}>
          {open ? <X /> : <Menu />}
        </button>
      </div>
    </div>
  </header>;
}

// Keep the WebAssembly runtime and editor out of the initial page load.
function DemoSection() {
  const host = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: "300px" });
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, []);
  return <section className="section demo" id="demo" ref={host} aria-labelledby="demo-heading">
    <p className="eyebrow" lang="en">Live demo</p>
    <h2 id="demo-heading">メモを資料にしてみよう。</h2>
    <p className="section-intro">見出しや表の数字を変えたら、そのままスライドに切り替えてみよう。</p>
    <div className="demo-slot">
      <Suspense fallback={<p role="status">デモを読み込み中…</p>}>{visible && <LiveDemo />}</Suspense>
    </div>
  </section>;
}

function LandingPage() {
  useEffect(() => {
    // The root page is code-split, so the browser may have looked up the fragment before mount.
    document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: "instant" });
  }, []);
  return <div id="top">
    <Header />
    <main>
      <div className="hero">
        <div className="hero-copy">
          <h1>Markdownのメモを、<span>そのまま資料に。<svg viewBox="0 0 380 20" preserveAspectRatio="none" aria-hidden="true">
            <path fill="currentColor" d="M2 13Q160 -7 364 6Q386 9 374 13Q196 6 7 20Z" />
          </svg></span></h1>
          <p>文書作成から表計算、プレゼンまで。<span>アプリを切り替えず、Cerudewひとつで。</span></p>
          <div className="actions">
            <a className="button primary" href={editor}>ブラウザで試す<ArrowRight /></a>
            <a className="button secondary" href="#download"><Download />ダウンロード</a>
          </div>
        </div>
        <Showcase />
      </div>
      <Features />
      <Media />
      <DemoSection />
      <section className="download" id="download" aria-labelledby="download-heading">
        <img src={`${import.meta.env.BASE_URL}cerudew.png`} width="80" height="80" alt="" />
        <h2 id="download-heading">Cerudewをはじめよう。</h2>
        <p className="section-intro">ブラウザですぐに書き始める。デスクトップ版ならオフラインで画像編集やHTML出力も。</p>
        <div className="actions">
          <a className="button primary" href={editor}>Web版を開く<ArrowRight /></a>
          <a className="button secondary" href={project + "/releases/latest"}><Download />デスクトップ版を入手</a>
        </div>
        <p className="platforms">Windows　/　macOS　/　Linux</p>
      </section>
    </main>
    <footer>
      <Brand />
      <nav aria-label="フッター">
        <a href={guide}>ヘルプ</a>
        <a href={project}>GitHub</a>
        <a href="./licenses/terms-ja.txt">利用規約</a>
        <a href="./licenses/privacy-ja.txt">プライバシー</a>
      </nav>
      <a className="icon-button" href="#top" aria-label="ページの先頭へ"><ArrowUp size={18} /></a>
    </footer>
  </div>;
}

createRoot(document.getElementById("root")!).render(<LandingPage />);
