"""Seçilen afişin (beyaz.html) baskı dosyaları: 100×70 cm, 300 dpi.

    python baski.py <klasör>

- afis-baski-cmyk.pdf  matbaa için: CMYK (FOGRA39), her yanda 3 mm kesim payı, yazılar vektör
- afis-baski-rgb.jpg   resim isteyen yer için: tam 11811×8268 piksel, sRGB, kesim paysız

Önce `node cikti.mjs paneller .` çalışmış olmalı. Ghostscript, poppler ve colord-data (FOGRA39L_coated.icc) ister.
"""
import subprocess
import sys
from pathlib import Path

import pikepdf
from PIL import Image, ImageCms

Image.MAX_IMAGE_PIXELS = None
BURA, DPI, PAY = Path(__file__).resolve().parent, 300, 3
ICC = Path("/usr/share/color/icc/colord/FOGRA39L_coated.icc")
EN, BOY = 1000, 700
KLASOR = Path(sys.argv[1]).resolve()
KLASOR.mkdir(parents=True, exist_ok=True)


def pt(mm):
    return mm * 72 / 25.4


def calistir(*k):
    subprocess.run([str(q) for q in k], check=True)


def node(*k):
    calistir("node", BURA / "cikti.mjs", *k)


def yazi_pdf():
    """300 dpi yazısız fon ile üstündeki canlı yazılar tek RGB PDF'te birleşir."""
    fon = KLASOR / "fon.png"
    node("zemin", fon)
    im = Image.open(fon).convert("RGB")
    assert im.size == (11882, 8339), im.size
    jpg = KLASOR / "fon.jpg"
    im.save(jpg, quality=97, subsampling=0, dpi=(DPI, DPI))
    node("yazi", KLASOR / "rgb.pdf", jpg)
    return KLASOR / "rgb.pdf"


def cmyk(gir, cik):
    ham = KLASOR / "cmyk-ham.pdf"
    calistir("gs", "-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.6",
             "-sColorConversionStrategy=CMYK", "-sProcessColorModel=DeviceCMYK", f"--permit-file-read={ICC}", f"-sOutputICCProfile={ICC}",
             "-dRenderIntent=1", "-dBlackPtComp=1", "-dOverrideICC=false",
             "-dDownsampleColorImages=false", "-dDownsampleGrayImages=false", "-dAutoFilterColorImages=false", "-dColorImageFilter=/DCTEncode",
             "-dEmbedAllFonts=true", "-dSubsetFonts=true", f"-sOutputFile={ham}",
             "-c", "<</ColorImageDict <</QFactor 0.1 /Blend 1 /HSamples [1 1 1 1] /VSamples [1 1 1 1]>>>> setdistillerparams", "-f", gir)
    with pikepdf.open(ham) as p:
        s = p.pages[0]
        ust = float(s.MediaBox[3])  # tarayıcı sayfayı yukarı yuvarlar; ölçüler sol üst köşeden alınır
        s.MediaBox = s.CropBox = s.BleedBox = [round(q, 3) for q in (0, ust - pt(BOY + 2 * PAY), pt(EN + 2 * PAY), ust)]
        s.TrimBox = [round(q, 3) for q in (pt(PAY), ust - pt(BOY + PAY), pt(PAY + EN), ust - pt(PAY))]
        prof = p.make_stream(ICC.read_bytes(), N=4)
        p.Root.OutputIntents = [p.make_indirect(pikepdf.Dictionary(
            Type=pikepdf.Name.OutputIntent, S=pikepdf.Name.GTS_PDFX, OutputConditionIdentifier="FOGRA39", RegistryName="http://www.color.org",
            Info="Coated FOGRA39 (ISO 12647-2:2004)", DestOutputProfile=prof))]
        with p.open_metadata() as m:
            m["dc:title"] = "Senaryodan Oyuna, stant afişi 100x70 cm"
        p.save(cik)


def resim(gir, cik):
    """Aynı PDF'in 300 dpi resmi; kesim payı atılır."""
    kok = KLASOR / "duz"
    calistir("pdftoppm", "-r", DPI, "-png", "-singlefile", gir, kok)
    im = Image.open(f"{kok}.png").convert("RGB")
    w, h = round(EN * DPI / 25.4), round(BOY * DPI / 25.4)
    p = round(PAY * DPI / 25.4)
    im.crop((p, p, p + w, p + h)).save(cik, quality=95, subsampling=0, dpi=(DPI, DPI),
                                       icc_profile=ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes())


if __name__ == "__main__":
    rgb = yazi_pdf()
    cmyk(rgb, KLASOR / "afis-baski-cmyk.pdf")
    resim(rgb, KLASOR / "afis-baski-rgb.jpg")
