"""Windows end-to-end checks. Run after cargo build --features probe."""
import argparse
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
EXE = ROOT / ("target/isolated release/Download Everything.exe" if "--release" in sys.argv else "target/debug/download-everything.exe")
DATA = EXE.parent / "de-integration"
LOG = DATA / "checks.txt"
sys.path.insert(0, str(ROOT / ".tools/py"))
DATA.mkdir(exist_ok=True)
os.environ["SE_AVOID_STATS"] = "true"
SLOW = bytes(range(256)) * 16384
REQUESTS = []
EXPORTS = []
SITE_VISITS = []
PAGE = """<!doctype html><html><head><meta charset=utf-8><title>Galeria de viagem</title>
<style>.banner{height:110px;background-image:url(/panorama.svg)}.capa::before{content:'';display:block;background:url(/flores.svg)}</style></head><body>
<img src="/serra.svg"><img src="/praia.svg"><div class="banner"></div>
<svg width="32" height="32" viewBox="0 0 32 32" aria-label="Vetor incorporado"><circle cx="16" cy="16" r="15" fill="teal"/></svg>
<video poster="/nuvens.svg" preload="none"><source src="/viagem.mp4"></video>
<audio src="/ondas.wav" preload="none"></audio>
<a href="/roteiro.pdf">Roteiro</a><a href="/a/pacote.zip">A</a><a href="/b/pacote.zip">B</a>
<a id="firefox" download href="/navegador.bin">Navegador</a>
<a id="wake" download href="/automatico.bin">Acordar</a>
<a href="file:///etc/test.jpg">sem acesso</a><a href="https://user:pass@example.test/file.png">credenciais</a>
<img src="/serra.svg" srcset="/serra-pequena.svg 1x, /serra-grande.svg 2x">
<div class="capa"></div><a href="/lista.m3u8">Streaming</a><img data-src="/depois.svg">
<script>setTimeout(()=>{let i=new Image(); i.src='/dinamica.svg'; document.body.appendChild(i)},200)</script>
</body></html>""".encode()

LESSON = """<!doctype html><html lang=pt-BR><meta charset=utf-8><title>Materiais da aula</title>
<body><a href="/other" id="unrelated">Materiais 3</a>
<div role="tablist" class="active"><button id="description" role="tab" aria-selected="true">Descrição</button><button id="materials" role="tab" aria-selected="false"><span>Materiais</span><small>3</small></button></div>
<div id="content"></div><template id="rows">
<div><div><strong>Class 1. Whats up Learners? - OVERCOME.pdf</strong><p>PDF - 885.10 KB</p></div>
  <button type="button" id="one"><span>Download</span><svg></svg></button></div>
<div><span>Class 1 - TEXT Dialogue.pdf</span><span>PDF - 176.63 KB</span>
  <div role="button" id="two" aria-label="Baixar arquivo"><span>Download</span></div></div>
<div><div><span>Class 1 - AUDIO Dialogue - OVERCOME.mp3</span><small>MP3 - 618.52 KB</small></div>
  <span style="cursor:pointer" id="three">Download</span></div>
<div hidden><strong>invisivel.pdf</strong><button>Download</button></div>
<div><strong>bloqueado.pdf</strong><button disabled>Download</button></div>
<div><strong>perigo.pdf</strong><button>Excluir</button></div>
<div><strong>executavel.exe</strong><button>Download</button></div>
<button>Download</button><img src="/nuvens.svg"></template>
<script>
window.clicked=[];
window.opens=0;
window.unrelated=0;
document.getElementById("unrelated").onclick=e=>{e.preventDefault();window.unrelated++};
const description=document.getElementById("description"), materials=document.getElementById("materials");
const panel=document.getElementById("content");
if(location.search.includes("retry")){
  const link=document.createElement("a");link.href="/roteiro.pdf";link.textContent="Roteiro";
  document.body.append(link);
}
if(location.search.includes("seguir")) {
  materials.removeAttribute("role");
  materials.parentElement.removeAttribute("role");
}
description.onclick=()=>{
  description.setAttribute("aria-selected","true");materials.setAttribute("aria-selected","false");
  panel.replaceChildren();
};
materials.onclick=()=>{
  window.opens++;
  description.setAttribute("aria-selected","false");materials.setAttribute("aria-selected","true");
  setTimeout(()=>{
    if(materials.getAttribute("aria-selected")!=="true")return;
    panel.replaceChildren(document.getElementById("rows").content.cloneNode(true));
for(const [id,file] of Object.entries({one:"Aula-1.pdf",two:"Leitura.pdf",three:"Dialogo.mp3"})) {
  document.getElementById(id).onclick=()=>{
    window.clicked.push(id);
    const a=document.createElement("a");
    a.download=file;
    a.href=URL.createObjectURL(new Blob(["material:"+file],{type:"application/octet-stream"}));
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),5000);
  };
}
  },location.search.includes("retry") ? 2400 : 420);
};
</script></body></html>""".encode()

def illustration(name):
    palette = [("#b5e6ef","#2a7f8c","#173e58"),("#ffdaac","#cf7865","#70465d"),("#b1dbbd","#549b91","#184c49"),("#dcd4fa","#8f8bce","#525485")]
    k = {"praia.svg":1,"panorama.svg":2,"nuvens.svg":3}.get(name,0)
    sky,hill,sea = palette[k]
    w,h=(1080,320) if name=="panorama.svg" else (480,300)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 300" preserveAspectRatio="none" width="{w}" height="{h}">
    <rect width="480" height="300" fill="{sky}"/><circle cx="{330-k*43}" cy="95" r="51" fill="#fff0ca"/>
    <path d="M0 190L125 78l145 124 110-60 100 62v96H0" fill="{hill}"/>
    <path d="M0 230Q95 150 210 222t270-35v113H0" fill="{sea}"/></svg>""".encode()

def archive(folder):
    buf=io.BytesIO()
    with zipfile.ZipFile(buf,"w") as f:
        entry=zipfile.ZipInfo("teste.txt",(2025,1,1,0,0,0))
        f.writestr(entry,folder.encode())
    return buf.getvalue()

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_POST(self):
        if self.path!="/gerar":
            self.send_error(405)
            return
        EXPORTS.append(1)
        payload=b"example,values\\n1,2"
        self.send_response(200)
        self.send_header("Content-Type","application/octet-stream")
        self.send_header("Content-Disposition",'attachment; filename="exportacao.csv"')
        self.send_header("Content-Length",str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
    def do_GET(self):
        path = urlsplit(self.path).path
        name = path.split("/")[-1]
        kind = "application/octet-stream"
        if path=="/pagina":
            data,kind=PAGE,"text/html; charset=utf-8"
            if urlsplit(self.path).query=="outra":
                data+=b'<script>fetch("/inicio-da-rede")</script>'
        elif path=="/inicio-da-rede":
            data=b"cabecalho do exemplo"
            self.send_response(200)
            self.send_header("Content-Type","application/octet-stream")
            self.send_header("Content-Disposition",'attachment; filename="precoce.xlsx"')
            self.send_header("Content-Length",str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        elif path=="/materiais" and urlsplit(self.path).query=="radix":
            data,kind=b'<!doctype html><meta charset=utf-8><title>Radix</title><main id="root"></main><script src="/fixture.js"></script>',"text/html; charset=utf-8"
        elif path=="/fixture.js":
            data,kind=(ROOT/".tools/radix-test/fixture.js").read_bytes(),"text/javascript; charset=utf-8"
        elif path=="/materiais": data,kind=LESSON,"text/html; charset=utf-8"
        elif path=="/site":
            data,kind=b"""<!doctype html><title>Acervo</title><a href="/inicio.pdf">Arquivo principal</a>
            <a href="/site/one#top">Mapas</a><a href="/site/one">Mapas</a><a href="/site/two">Rotas</a>
            <a href="/site/escape">Saida</a><a href="/site/slow">Lento</a><a href="/site#menu">Inicio</a>
            <a href="http://localhost:PORT/site/forbidden">Outro site</a><a href="/site/account">Conta</a>
            <a href="/site/delete?id=4">Excluir</a><a href="/site/private?token=abc">Privado</a>
            <form action="/site/submit"><a href="/site/form">Enviar</a></form>""".replace(b"PORT",str(self.server.server_port).encode()),"text/html"
        elif path.startswith("/site/"):
            SITE_VISITS.append((path,"SITE_CHOSEN" in report(),any(self.headers.get(k) for k in ("Cookie","Authorization","Referer"))))
            if path=="/site/escape":
                self.send_response(302)
                self.send_header("Location",BASE.replace("127.0.0.1","localhost")+"/site/forbidden")
                self.end_headers()
                return
            if path=="/site/slow":
                time.sleep(1.8)
                data=b'<a href="/atrasado.pdf">Depois</a>'
            elif path=="/site/one":
                data=b"""<a href="/site">Ciclo</a><a href="/site/two">Seguinte</a><a href="/site/third">Mais</a>
                <a href="/ficha.pdf" data-size="4096">Dados</a><a href="/pequeno.pdf" data-size="50">Menor</a>
                <a href="https://cdn.example.org/docs/rota.pdf?id=1">Rota 1</a><video src="/aula.mp4"></video>"""
            elif path=="/site/two":
                data=b"""<a href="/ficha.pdf">Duplicado</a><a href="https://cdn.example.org/docs/rota.pdf?id=2">Rota 2</a>
                <a href="/anexo" download="colecao.pdf">Colecao</a><a href="/conta/logout">Sair</a>"""
            else:
                self.send_error(403)
                return
            kind="text/html"
        elif path=="/actions":
            data,kind=b"""<!doctype html><meta charset="utf-8"><title>Arquivos</title>
              <a id="link" href="/somente.pdf">Somente um</a>
              <p id="trecho"><a href="/a.zip">Parte inicial</a><span id="texto"> Intervalo selecionado </span><a href="/b.mp3">Parte final</a></p>
              <a href="/outro.zip">Fora</a><a href="/perfil">Minha conta</a>
              <button id="ambiguous">Download</button><button>Continuar</button>
              <form method="post" action="/gerar" target="gerador"><input name="f" type="hidden" value="csv">
                <button id="exportar">Exportar CSV</button></form>
              <iframe name="gerador"></iframe>
              <script>window.presses=0;document.addEventListener("click",()=>window.presses++)</script>""","text/html"
        elif path=="/delayed":
            data,kind=b"""<!doctype html><meta charset=utf-8><title>Loading test</title>
            <a href="/antes.pdf">Antes</a>
            <img src="/mini-350x200.svg" width="350" height="200">
            <script>
            setTimeout(()=>fetch('/clip?id=15'),2100);
            setTimeout(()=>{
              document.querySelector("img").srcset="/mini-350x200.svg 350w, /grande-1400x800.svg 1400w";
              document.body.insertAdjacentHTML('beforeend','<a href="/depois.pdf">Novo</a><a href="/depois.pdf">Repetido</a>');
              fetch('/tabela');
            },3100);
            </script>""","text/html"
        elif path=="/tabela":
            data,kind=b"fixture","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        elif path=="/clip":
            data,kind=b"fixture","video/mp4"
        elif path in ("/real.pdf","/anexo-real"):
            data,kind=b"%PDF-1.4\n%%EOF\n","application/pdf"
        elif path=="/login.pdf":
            data,kind=b'<title>Login</title><form><input type="password"></form>',"text/html"
        elif path in ("/anexo-falso","/falso.pdf"):
            data,kind=b'<title>Login</title><form><input type="password"></form>',"text/html; charset=utf-8"
        elif path=="/link-falso":
            data,kind=b'<title>Anexo</title><a href="/falso.pdf">Documento</a>',"text/html"
        elif path=="/outra-pagina":
            data,kind=b'<title>Fim</title><a href="/unico.zip">OK</a>',"text/html"
        elif path=="/muda":
            data,kind=b"""<title>Inicio</title><a href="/primeiro.pdf">Um</a>
            <script>setTimeout(()=>{history.pushState({},'', '/fora');document.body.insertAdjacentHTML('beforeend','<a href="/mistura.pdf">Outra</a>')},2500)</script>""","text/html"
        elif path=="/redirecionar":
            self.send_response(302)
            self.send_header("Location","/delayed")
            self.end_headers()
            return
        elif path=="/playback":
            data,kind=("""<!doctype html><meta charset="utf-8"><title>Teste de reprodução</title>
            <a href="/roteiro.pdf">Material</a><video title="Primeiro" muted autoplay></video>
            <iframe src="http://localhost:PORT/quadro-video"></iframe>
            <script>const v=document.querySelector('video'),c=document.createElement('canvas');
              c.width=320;c.height=180;v.srcObject=c.captureStream(10);
              setInterval(()=>{c.getContext('2d').fillRect(0,0,100,60)},100);v.play()</script>"""
            .replace("PORT",str(self.server.server_port)).encode()),"text/html; charset=utf-8"
        elif path=="/quadro-video":
            data,kind=b'<title>Quadro</title><video preload="none" title="Outro site" src="/aula.mp4"></video>',"text/html"
        elif path=="/player":
            data,kind=b'<html><body><a download href="/quadro.epub">Livro</a></body></html>',"text/html"
        elif path=="/manifest.mpd" or (name.startswith(("chunk-stream","init-stream")) and name.endswith(".m4s")):
            data,kind=(DATA/name).read_bytes(),("application/dash+xml" if path=="/manifest.mpd" else "video/iso.segment")
        elif path=="/vimeo":
            # Public Vimeo Player SDK example. No playback or download is started.
            data,kind=b"""<!doctype html><meta charset="utf-8"><title>Vimeo Player</title>
              <iframe src="https://player.vimeo.com/video/76979871" title="Vimeo"></iframe>""","text/html"
        elif path=="/aviso":
            # The iframe uses srcdoc. No Hotmart or third-party request is issued.
            data,kind=b"""<!doctype html><html lang="pt-BR"><title>Aula de teste</title>
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'self'">
            <iframe src="https://player.hotmart.com/aula" srcdoc="<p>Aula de teste</p>"></iframe>
            <a href="/roteiro.pdf">Roteiro</a></html>""","text/html"
        elif path=="/copia":
            data,kind=b"""<!doctype html><html><title>Uma foto</title><body>
            <img alt="Como escolher o container certo" data-lpage="https://containerdesign.com.br/como-escolher-o-container-certo/"
            src="https://containerdesign.com.br/wp-content/uploads/2024/01/alconet-1-4-480x360.jpg?preview=1"></body></html>""","text/html"
        elif path=="/arquivo": data,kind=b"%PDF-1.4","application/pdf"
        elif (path=="/lista.m3u8" or name in {"lista0.ts","lista1.ts","lista2.ts","lista3.ts"}) and (DATA/name).is_file():
            data,kind=(DATA/name).read_bytes(),("application/vnd.apple.mpegurl" if path=="/lista.m3u8" else "video/mp2t")
        elif name.endswith(".svg"): data,kind=illustration(name),"image/svg+xml"
        elif name.endswith(".zip"): data,kind=archive(path),"application/zip"
        elif name.endswith(".bin"): data=SLOW if name!="automatico.bin" else SLOW[:8192]
        else:
            self.send_error(404)
            return
        headers=self.headers
        start=int((headers.get("Range") or "bytes=0-").split("=")[1].split("-")[0])
        REQUESTS.append((path, start, headers.get("If-Range")))
        self.send_response(206 if start else 200)
        self.send_header("Content-Type",kind)
        if path in ("/anexo-falso","/falso.pdf"):
            self.send_header("Content-Disposition",'attachment; filename="Guia.pdf"')
        if path=="/anexo-real":
            self.send_header("Content-Disposition",'attachment; filename="Guia-real.pdf"')
        if name.endswith((".bin",".zip")): self.send_header("Content-Disposition",f'attachment; filename="{name}"')
        self.send_header("Accept-Ranges","bytes")
        self.send_header("ETag",'"teste-123"')
        if start: self.send_header("Content-Range",f"bytes {start}-{len(data)-1}/{len(data)}")
        self.send_header("Content-Length",str(len(data)-start))
        self.send_header("Cache-Control","no-store")
        self.end_headers()
        try:
            for i in range(start,len(data),32768):
                self.wfile.write(data[i:i+32768])
                if len(data)>100000: time.sleep(.036)
        except OSError: pass

def report():
    return LOG.read_text(encoding="utf-8") if LOG.exists() else ""

def wait(text,seconds):
    for _ in range(seconds*10):
        body=report()
        if text in body: return
        if "FALHA" in body: break
        time.sleep(.1)
    raise AssertionError(f"Esperando {text}\n"+report())

def run(phase):
    (DATA/"phase.txt").write_text(phase,encoding="utf-8")
    return subprocess.Popen([str(EXE)],creationflags=subprocess.CREATE_NO_WINDOW)

def scenario(phase):
    app=run(phase)
    try:
        wait(phase.upper()+"_OK",160 if phase in ("gallery","vimeo") else 40)
        assert app.wait(timeout=5)==0
        if phase=="site_search":
            assert SITE_VISITS==[("/site/"+page,True,False) for page in ("one","two","escape","slow")], SITE_VISITS
            print("OK  Visitas somente por escolha, sem cookies, autenticação, nova camada ou destinos externos.",flush=True)
        if phase=="gallery":
            photo=max((DATA/"downloads").rglob("*9460188482*.jpg"),key=lambda p:p.stat().st_mtime)
            info=json.loads(subprocess.check_output([str(EXE.parent/"video/ffprobe.exe"),"-v","error","-show_entries",
                "stream=width,height","-of","json",str(photo)],text=True))
            stream=info["streams"][0]
            dims=f"{stream['width']}x{stream['height']}"
            assert "PHOTO_SIZE "+dims+"\n" in report(), "A resolução do arquivo salvo diverge da galeria"
            print("OK  JPEG salvo com a mesma resolução da galeria e validado por ffprobe.",dims,flush=True)
    finally:
        if app.poll() is None: app.terminate()

def manual():
    import shutil
    folder=DATA/"downloads"
    if folder.exists():
        assert folder.resolve()==folder.absolute() and folder.resolve().is_relative_to((ROOT/"target").resolve())
        shutil.rmtree(folder)
    (DATA/"historico.json").unlink(missing_ok=True)
    app=run("manual")
    try:
        wait("MANUAL_OK",65)
        assert app.wait(timeout=5)==0
        paths=list(folder.rglob("*.zip"))
        assert {p.read_bytes() for p in paths}=={archive("/a/pacote.zip"),archive("/b/pacote.zip")}
        assert (folder/"Outros/lento.bin").read_bytes()==SLOW
        assert any(b"<circle" in f.read_bytes() for f in folder.rglob("incorporado-*.svg"))
        assert not list(folder.rglob("*.part"))
        assert any(p=="/lento.bin" and start>0 and tag=='"teste-123"' for p,start,tag in REQUESTS)
        assert "127.0.0.1" not in (DATA/"historico.json").read_text("utf-8")
        print("OK  Integridade dos arquivos, Range, limpeza dos temporários e histórico",flush=True)
    finally:
        if app.poll() is None: app.terminate()

def isolated_browser(dest, shortcuts=False):
    from selenium import webdriver
    from selenium.webdriver.firefox.service import Service
    opts=webdriver.FirefoxOptions()
    opts.add_argument("-headless")
    opts.accept_insecure_certs=False
    opts.binary_location=str(Path(os.environ["ProgramFiles"])/"Mozilla Firefox/firefox.exe")
    for prop,val in {"browser.download.folderList":2, "browser.download.dir":str(dest),
            "browser.download.useDownloadDir":True,"browser.download.alwaysOpenPanel":False,
            "browser.helperApps.neverAsk.saveToDisk":"application/octet-stream,application/zip",
            "browser.shell.checkDefaultBrowser":False,"browser.startup.page":0,"browser.aboutwelcome.enabled":False}.items():
        opts.set_preference(prop,val)
    gecko=next((ROOT/".tools/selenium-cache/geckodriver").rglob("geckodriver.exe"))
    args=["--allow-system-access"] if shortcuts else []
    return webdriver.Firefox(options=opts, service=Service(executable_path=str(gecko),service_args=args,log_output=str(DATA/"gecko.log")))

def panels():
    from panels import check_panels
    with isolated_browser(DATA) as browser:
        scripts="\n".join((ROOT/"firefox"/script).read_text("utf-8") for script in ("materials.js","lesson.js"))
        check_panels(browser, BASE, scripts)

def permission_dialog(browser, ok):
    """Only the add-on in this disposable Firefox profile, on loopback fixtures."""
    from selenium.webdriver.support.ui import WebDriverWait
    home=browser.current_window_handle
    WebDriverWait(browser,10).until(lambda b:len(b.window_handles)>1)
    browser.switch_to.window(next(w for w in browser.window_handles if w!=home))
    button=WebDriverWait(browser,6).until(lambda b:b.find_element("id","enable"))
    assert "localhost" in browser.find_element("tag name","main").text
    button.click()
    with browser.context(browser.CONTEXT_CHROME):
        WebDriverWait(browser,8).until(lambda b:b.execute_script("""
            const prompt=[...document.querySelectorAll('popupnotification')].find(e=>!e.hidden && e.id.includes("webext-permissions"));
            const b=prompt?.querySelector(".popup-notification-"+(arguments[0]?"primary":"secondary")+"-button");
            if (!b || b.disabled) return false;
            b.click();return true;""",ok))
    WebDriverWait(browser,8).until(lambda b:len(b.window_handles)==1)
    browser.switch_to.window(home)

def menu_action(browser,target,title):
    from selenium.webdriver.common.action_chains import ActionChains
    from selenium.webdriver.support.ui import WebDriverWait
    ActionChains(browser).context_click(browser.find_element("id",target)).perform()
    with browser.context(browser.CONTEXT_CHROME):
        WebDriverWait(browser,5).until(lambda b:b.execute_script("""
            const menu=document.getElementById('contentAreaContextMenu');
            const item=[...menu.querySelectorAll('menuitem')].find(e=>e.label===arguments[0] && !e.hidden && !e.disabled);
            if(!item)return false;
            item.doCommand();menu.hidePopup();return true;
        """,title))

def firefox(materials=False, retry=False, radix=False, playback=False, actions=False):
    prior=DATA/"historico.json"
    if prior.is_file():
        records=json.loads(prior.read_text(encoding="utf-8"))
        prior.write_text(json.dumps([r for r in records if r["source"]!="firefox"]),encoding="utf-8")
    from selenium.webdriver.common.action_chains import ActionChains
    from selenium.webdriver.common.keys import Keys
    dest=DATA/("firefox-"+str(time.time_ns()))
    dest.mkdir()
    phase="actions" if actions else "playback" if playback else "radix" if radix else "retry" if retry else "materials" if materials else "firefox"
    if radix:
        subprocess.run(["node",str(ROOT/"tests/support/bundle-radix.cjs")],cwd=ROOT,check=True)
    app=run(phase)
    browser=None
    try:
        wait("INÍCIO "+phase,12)
        browser=isolated_browser(dest, shortcuts=True)
        print("Firefox",browser.capabilities["browserVersion"],flush=True)
        addon=DATA/"Firefox/Download-Everything.zip"
        print("Extensão",browser.install_web_extension(str(addon),permanent=False),flush=True)
        browser.get(BASE+("/actions" if actions else "/playback" if playback else "/materiais?radix" if radix else "/materiais?retry" if retry else "/materiais" if materials else "/pagina"))
        if playback:
            from selenium.webdriver.support.ui import WebDriverWait
            WebDriverWait(browser,9).until(lambda b:b.execute_script("const v=document.querySelector('video');return !v.paused && v.readyState>=2"))
        if radix:
            from selenium.webdriver.support.ui import WebDriverWait
            selector='#lesson-tabs button[role="tab"][aria-controls$="-content-materials"]'
            WebDriverWait(browser,8).until(lambda b:b.find_elements("css selector", selector))
            browser.execute_script("document.querySelector(arguments[0]).click()",selector)
            assert browser.find_element("css selector",selector).get_attribute("aria-selected")=="false"
            print("OK  Clique simples reproduziu a seção ainda fechada no componente real",flush=True)
        if retry:
            browser.execute_script("document.querySelector('#materials').setAttribute('aria-disabled','true')")
        wait("Canal nativo com o Firefox",22)
        time.sleep(1)
        with browser.context(browser.CONTEXT_CHROME):
            ActionChains(browser).key_down(Keys.ALT).key_down(Keys.SHIFT).send_keys('d').key_up(Keys.SHIFT).key_up(Keys.ALT).perform()
        time.sleep(1.3)
        if actions:
            wait("REVELAR",16)
            assert browser.execute_script("return window.presses")==0 and not EXPORTS
            from selenium.webdriver.support.ui import WebDriverWait
            WebDriverWait(browser,8).until(lambda b:b.execute_script("return document.activeElement.id==='exportar'"))
            assert not EXPORTS and browser.execute_script("return window.presses")==0
            browser.find_element("id","exportar").click()
            wait("MENU_LINK",16)
            assert EXPORTS==[1] and browser.execute_script("return window.presses")==1
            menu_action(browser,"link","Analisar este link")
            wait("MENU_SELECAO",14)
            browser.execute_script("""
              const a=document.querySelectorAll('#trecho a'),range=document.createRange();
              range.setStart(a[0].firstChild,3);range.setEnd(a[1].firstChild,4);
              getSelection().removeAllRanges();getSelection().addRange(range);
            """)
            menu_action(browser,"texto","Analisar seleção")
            wait("FECHAR_CONTEXTO",12)
            original=browser.current_window_handle
            browser.switch_to.new_window("tab")
            fallback=browser.current_window_handle
            browser.get(BASE+"/actions?outra")
            browser.switch_to.window(original)
            browser.close()
            browser.switch_to.window(fallback)
            wait("ACTIONS_OK",12)
            assert app.wait(timeout=8)==0
            assert browser.execute_script("return window.presses")==0 and EXPORTS==[1]
            assert len(list(dest.glob("exportacao*.csv")))==1
            return
        if playback:
            wait("NEGAR_QUADRO",15)
            permission_dialog(browser,False)
            wait("PERMITIR_QUADRO",12)
            permission_dialog(browser,True)
            wait("NOVO_PLAYER",20)
            browser.execute_script("""const v=document.createElement('video');
                v.title="Tardio";v.preload="none";v.src="/tardio.mp4";document.body.append(v)""")
            wait("NAVEGAR_AULA",14)
            browser.execute_script("""history.pushState({},'','/playback?nova');
                document.querySelector('video').dispatchEvent(new Event("encrypted"));
                const a=document.createElement('a');a.href='/outra.pdf';a.download='outra.pdf';document.body.append(a);""")
            wait("PLAYBACK_OK",15)
            assert app.wait(timeout=8)==0
            assert not any(p.is_file() for p in dest.iterdir())
            return
        if phase=="firefox" and "Aba analisada" not in report():
            with browser.context(browser.CONTEXT_CHROME):
                print("Comando",browser.execute_script("""const key=document.querySelector('#ext-keyset-id-download-everything_local_app key'); key.doCommand(); return key.outerHTML;"""),flush=True)
                time.sleep(1)
                if "Aba analisada" not in report():
                    browser.find_element('id','unified-extensions-button').click()
                    time.sleep(.35)
                    print("Botão",browser.execute_script("""return Array.from(document.querySelectorAll('[id*=download-everything]')).map(e=>[e.localName,e.id,e.getAttribute("tooltiptext")])"""),flush=True)
                    browser.find_element("css selector","#download-everything_local_app-browser-action .unified-extensions-item-action-button").click()
        if radix:
            wait("RADIX_OK",22)
            assert browser.execute_script("return [window.changes,window.actions]")==[["materials"],0]
            assert browser.find_element("css selector",selector).get_attribute("aria-selected")=="true"
            assert app.wait(timeout=8)==0
            print("OK  Uma troca de painel Radix e nenhum pedido de download",flush=True)
            # A second lesson uses the add-on with the Windows app closed.
            # The page intentionally holds the attachments back for 2.4 s.
            (DATA/"phase.txt").write_text("cold",encoding="utf-8")
            browser.get(BASE+"/materiais?retry")
            time.sleep(1)
            with browser.context(browser.CONTEXT_CHROME):
                start=time.perf_counter()
                ActionChains(browser).key_down(Keys.ALT).key_down(Keys.SHIFT).send_keys('d').key_up(Keys.SHIFT).key_up(Keys.ALT).perform()
            wait("COLD_FIRST",12)
            first=time.perf_counter()-start
            wait("COLD_OK",12)
            last=time.perf_counter()-start
            assert first<last and browser.execute_script("return window.clicked")==[]
            print(f"OK  Atalho com app fechado, galeria em {first:.2f}s, anexos em {last:.2f}s",flush=True)
            time.sleep(.45)
            return
        if retry:
            wait("LIBERAR_MATERIAIS",24)
            assert browser.execute_script("return [window.clicked,window.opens,window.unrelated]")==[[],0,0]
            browser.execute_script("document.querySelector('#materials').removeAttribute('aria-disabled')")
            wait("RETRY_OK",24)
            assert browser.execute_script("return [window.clicked,window.opens,window.unrelated]")==[[],1,0]
            assert app.wait(timeout=8)==0
            print("OK  Nova tentativa sem novo atalho, clique em download ou navegação",flush=True)
            return
        if materials:
            wait("MATERIAIS_LISTADOS",30)
            assert browser.execute_script("return window.clicked")==[]
            assert browser.execute_script("return [window.opens,window.unrelated]")==[1,0]
            browser.execute_script("document.querySelector('strong').textContent='outra-aula.pdf'")
            wait("MATERIAL_RECUSADO",15)
            assert browser.execute_script("return window.clicked")==[]
            browser.execute_script("document.querySelector('strong').textContent='Class 1. Whats up Learners? - OVERCOME.pdf'")
            with browser.context(browser.CONTEXT_CHROME):
                browser.execute_script("""document.querySelector('#ext-keyset-id-download-everything_local_app key').doCommand()""")
            wait("MATERIAIS_OK",35)
            assert app.wait(timeout=8)==0
            assert sorted(browser.execute_script("return window.clicked"))==["one","three","two"]
            assert browser.execute_script("return [window.opens,window.unrelated]")==[1,0]
            for file in ("Aula-1.pdf","Leitura.pdf","Dialogo.mp3"):
                assert (dest/file).read_bytes()==("material:"+file).encode()
            print("OK  Cada botão foi acionado uma vez. Dois PDFs e um MP3 conferidos byte a byte.",flush=True)
            return
        wait("PERMITIR",30)
        home=browser.current_window_handle
        for attempt in range(40):
            tabs=browser.window_handles
            if len(tabs)>1: break
            time.sleep(.1)
        original=next(w for w in tabs if w!=home)
        browser.switch_to.window(original)
        time.sleep(.4)
        browser.find_element("id","enable").click()
        time.sleep(1.8)
        with browser.context(browser.CONTEXT_CHROME):
            # Only the disposable WebDriver profile and the local test extension.
            if "Acompanhamento autorizado" not in report():
                print("Permissão",browser.execute_script("""const items=Array.from(document.querySelectorAll('popupnotification')).filter(e=>!e.hidden);
                    const prompt=items.find(e=>e.id.includes("webext-permissions"));
                    const button=prompt?.querySelector('.popup-notification-primary-button');
                    const info=items.map(e=>[e.id,e.button?.label,e.getBoundingClientRect().width]);
                    if(button && !button.disabled)button.click(); return info;"""),flush=True)
        print(browser.find_element("id","status").text,flush=True)
        wait("Acompanhamento autorizado",16)
        browser.switch_to.window(home)
        browser.get(BASE+"/materiais?seguir")
        wait("EXPANDIR_MATERIAIS",28)
        browser.execute_script("""
          const row=document.createElement("section");
          row.innerHTML='<div><b>Resumo da aula.pdf</b><small> PDF - 234.56 KB</small></div><a href="/arquivo">Download</a>';
          document.body.append(row);
          const host=document.createElement('div');
          host.attachShadow({mode:"open"}).innerHTML='<article><b>Texto do áudio.pdf</b><button type="button">Baixar</button></article>';
          document.body.append(host);
          const other=document.createElement('div');
          other.innerHTML='<b>Guia de atividades.pdf</b><span>PDF - 110.20 KB</span><button><span>Download</span><svg></svg></button><button title="Download"><svg></svg></button>';
          document.body.append(other);
        """)
        wait("MATERIAIS_AUTOMATICOS",25)
        assert browser.execute_script("return window.clicked")==[]
        browser.find_element("id","description").click()
        wait("DESCRICAO_PRESERVADA",18)
        assert browser.execute_script("return [window.opens,window.unrelated]")==[1,0]
        assert browser.find_element("id","description").get_attribute("aria-selected")=="true"
        browser.get(BASE+"/pagina?outra")
        wait("ALTERAR",30)
        browser.execute_script("""document.querySelector("img").setAttribute("data-original","/original-2000x1500.svg");fetch("/arquivo");""")
        wait("QUADRO",35)
        browser.execute_script("""const frame=document.createElement('iframe'); frame.src="http://localhost:"+location.port+"/player"; document.body.append(frame);""")
        wait("CLICK",28)
        browser.find_element("id","firefox").click()
        wait("FIREFOX_OK",35)
        assert app.wait(timeout=8)==0
        assert (dest/"pacote.zip").read_bytes()==archive("/a/pacote.zip")
        assert (dest/"navegador.bin").read_bytes()==SLOW
        (DATA/"phase.txt").write_text("wake",encoding="utf-8")
        time.sleep(1.1)
        browser.find_element("id","wake").click()
        wait("AUTO_OK",24)
        assert (dest/"automatico.bin").read_bytes()==SLOW[:8192]
        time.sleep(.5)
        print("OK  Integridade dos arquivos recebidos pelo Firefox",flush=True)
    finally:
        if browser: browser.quit()
        if app.poll() is None: app.terminate()

def media():
    ff=EXE.parent/"video/ffmpeg.exe"
    subprocess.run([str(ff),"-loglevel","error","-y","-f","lavfi","-i","testsrc2=size=320x240:rate=25",
        "-f","lavfi","-i","sine=frequency=440","-t","3","-c:v","mpeg2video","-g","25","-c:a","aac",
        "-hls_time","1","-hls_list_size","0","-f","hls","lista.m3u8"],cwd=DATA,check=True)
    subprocess.run([str(ff),"-loglevel","error","-y","-f","lavfi","-i","testsrc2=size=320x240:rate=25",
        "-f","lavfi","-i","sine=frequency=440","-t","3","-c:v","mpeg4","-g","25","-c:a","aac",
        "-seg_duration","1","-f","dash","manifest.mpd"],cwd=DATA,check=True)
    (DATA/"historico.json").unlink(missing_ok=True)
    app=run("media")
    try:
        wait("MEDIA_OK",320)
        assert app.wait(timeout=6)==0
        for name in ("*144p*.mp4","lista*.mp4","manifest*.mp4"):
            path=max((DATA/"downloads").rglob(name),key=lambda f:f.stat().st_mtime)
            streams=subprocess.check_output([str(ff.with_name("ffprobe.exe")),"-v","error","-show_entries",
                "stream=codec_type,width,height,duration","-of","json",str(path)],text=True)
            print(path.name,streams,flush=True)
            info=json.loads(streams)["streams"]
            assert {"video","audio"} <= {s["codec_type"] for s in info}
            assert any(s.get("height")== (144 if "144p" in name else 240) for s in info)
    finally:
        if app.poll() is None:app.terminate()

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--release",action="store_true",help="Use the separately staged static probe under target/isolated release")
    parser.add_argument("mode",choices=["manual","firefox","media","vimeo","notices","materials","gallery","panels","retry","radix","playback","manual_late","actions","site_search","design","all"],default="all",nargs="?")
    mode=parser.parse_args().mode
    LOG.write_text("",encoding="utf-8")
    (DATA/"sem-integracao").unlink(missing_ok=True)
    (DATA/"fatal.txt").unlink(missing_ok=True)
    server=ThreadingHTTPServer(("127.0.0.1",0),Handler)
    BASE="http://127.0.0.1:"+str(server.server_port)
    (DATA/"url.txt").write_text(BASE,encoding="utf-8")
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        if mode in ("notices","all"): scenario("notices")
        if mode in ("design","all"): scenario("design")
        if mode=="gallery": scenario("gallery")
        if mode in ("site_search","all"): scenario("site_search")
        if mode in ("manual_late","all"): scenario("manual_late")
        if mode in ("manual","all"): manual()
        if mode in ("panels","all"): panels()
        if mode in ("materials","all"): firefox(materials=True)
        if mode in ("retry","all"): firefox(retry=True)
        if mode in ("radix","all"): firefox(radix=True)
        if mode in ("playback","all"): firefox(playback=True)
        if mode in ("actions","all"): firefox(actions=True)
        if mode in ("firefox","all"): firefox()
        if mode=="media": media()
        if mode=="vimeo": scenario("vimeo")
    finally:
        print(report(),flush=True)
        if (DATA/"fatal.txt").exists(): print((DATA/"fatal.txt").read_text(encoding="utf-8"))
        server.shutdown()
        subprocess.run([str(EXE),"--unregister"],check=True)
