import { ListingMediaViewer, type ListingMedia } from "@/components/ListingMediaViewer";
import { extractWatchSpecifications } from "@/lib/watchSpecifications";
import { useLocalizedContent } from "@/i18n/localizedContent";
import { useLocalizedText } from "@/i18n/localizedText";
import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { getProductBySlug, type Product } from "@/data/products";
import { FixedPriceMetadata } from "@/components/FixedPriceMetadata";
import { AuctionMetadata } from "@/components/AuctionMetadata";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  ArrowLeft,
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Expand,
  ExternalLink,
  Play,
} from "lucide-react";
import { useLanguage } from "@/i18n/LanguageProvider";
import { SEO, SITE_NAME, SITE_URL } from "@/components/SEO";

const LIVE_PRODUCT_REFRESH_MS = 30_000;

function getItemNumber(product: Product): string | undefined {
  const urlMatch = product.traderaUrl.match(/\/item\/\d+\/(\d+)\//);
  return urlMatch?.[1] || product.id || undefined;
}

const ProductDetail = () => {
  const content = useLocalizedContent();
  const tx = useLocalizedText();
  const { slug } = useParams<{ slug: string }>();
  const { lang, t } = useLanguage();
  const [product, setProduct] = useState<Product | undefined>();
  const [selectedImageIndex, setSelectedImageIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchProduct = async (showLoading = false) => {
    if (!slug) return;
    if (showLoading) {
      setLoading(true);
    }
    setError(false);
    try {
      const data = await getProductBySlug(slug);
      setProduct(data);
      setSelectedImageIndex((currentIndex) => {
        if (!data) return 0;

        const imageCount = (data.images?.length || 1) + (data.videoUrl ? 1 : 0);
        return currentIndex >= imageCount ? 0 : currentIndex;
      });
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProduct(true);
    window.scrollTo(0, 0);

    const intervalId = window.setInterval(() => {
      fetchProduct();
    }, LIVE_PRODUCT_REFRESH_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        fetchProduct();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [slug]);

  const galleryImages = product?.images?.length ? product.images : product ? [product.imageUrl] : [];
  const galleryMedia: ListingMedia[] = [
    ...(product?.videoUrl ? [{kind: "video" as const, src: product.videoUrl, poster: product.videoPosterUrl || product.imageUrl}] : []),
    ...galleryImages.map(src => ({kind: "image" as const, src})),
  ];
  const selectedMedia = galleryMedia[selectedImageIndex];
  const videoLabel = ({en: "Watch video", da: "Se video", sv: "Se video", no: "Se video"})[lang];
  const specifications = extractWatchSpecifications(product?.fullDescription);
  const labelIndex = ({ en: 1, da: 2, sv: 3, no: 4 } as const)[lang];
  const seoDescription = product
    ? lang === "da"
      ? product.shortDescription ||
        product.fullDescription?.slice(0, 155) ||
        `View ${content(product.title)} at GrandpasHeritage. A vintage watch with an honest description and purchase through Tradera.`
      : t("detail.descriptionFallback")
    : "GrandpasHeritage curates vintage watches with character, patina, and honest descriptions.";

  const showPreviousImage = () => {
    if (galleryMedia.length < 2) return;
    setSelectedImageIndex((current) => (current === 0 ? galleryMedia.length - 1 : current - 1));
  };

  const showNextImage = () => {
    if (galleryMedia.length < 2) return;
    setSelectedImageIndex((current) => (current === galleryMedia.length - 1 ? 0 : current + 1));
  };

  return (
    <div className="min-h-screen bg-background paper-texture">
      <SEO
        title={product ? `${content(product.title)} | GrandpasHeritage` : "Vintage watch | GrandpasHeritage"}
        description={seoDescription}
        canonicalPath={slug ? `/watch/${slug}` : "/"}
        image={product?.imageUrl}
        type={product ? "product" : "website"}
        robots={product || loading ? "index, follow" : "noindex, follow"}
        jsonLd={
          product
            ? {
                "@context": "https://schema.org",
                "@type": "Product",
                name: product.title,
                description: seoDescription,
                image: galleryImages.length > 0 ? galleryImages : [product.imageUrl],
                url: `${SITE_URL}/watch/${product.slug}`,
                brand: {
                  "@type": "Brand",
                  name: SITE_NAME,
                },
                offers: {
                  "@type": "Offer",
                  url: product.traderaUrl,
                  priceCurrency: product.currency || "SEK",
                  price: product.listingType === "fixed-price" ? product.fixedPrice : product.currentBidPrice || product.startingBidPrice || undefined,
                  availability: "https://schema.org/InStock",
                },
              }
            : undefined
        }
      />
      <Navbar />
      <main id="main-content" className="mx-auto max-w-[1200px] px-6 py-8 md:py-16">
        <Link
          to="/#collection"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-primary transition-colors duration-150 hover:text-navy-hover mb-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("detail.back")}
        </Link>

        {loading && (
          <div className="grid gap-8 md:grid-cols-2">
            <Skeleton className="aspect-square w-full rounded-lg bg-secondary" />
            <div className="space-y-4">
              <Skeleton className="h-8 w-3/4 bg-secondary" />
              <Skeleton className="h-4 w-full bg-secondary" />
              <Skeleton className="h-4 w-full bg-secondary" />
              <Skeleton className="h-4 w-2/3 bg-secondary" />
              <Skeleton className="h-12 w-48 bg-secondary mt-6" />
            </div>
          </div>
        )}

        {error && (
          <div className="text-center py-16 space-y-4">
            <p className="text-muted-foreground">{t("detail.errorLoad")}</p>
            <div className="flex items-center justify-center gap-4">
              <button
                onClick={() => fetchProduct(true)}
                className="cta-press inline-flex h-10 items-center rounded-md bg-primary px-6 text-sm font-medium text-primary-foreground transition-colors duration-150 hover:bg-navy-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {t("detail.tryAgain")}
              </button>
              <a
                href="https://www.tradera.com/da/profile/items/6841860/grandpasheritage"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-primary hover:text-navy-hover"
              >
                {t("detail.browseTradera")}
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        )}

        {!loading && !error && !product && (
          <div className="text-center py-16">
            <p className="text-muted-foreground">{t("detail.notFound")}</p>
            <Link to="/" className="text-primary hover:text-navy-hover text-sm mt-4 inline-block">
              {t("detail.return")}
            </Link>
          </div>
        )}

        {!loading && !error && product && (
          <article className="grid gap-8 md:grid-cols-2 md:gap-12">
            {/* Image */}
            <div className="space-y-4">
              <div className="group relative overflow-hidden rounded-lg border border-border/70 bg-secondary shadow-[0_18px_50px_-24px_rgba(44,33,24,0.45)]">
                {selectedMedia && <ListingMediaViewer media={selectedMedia} title={product.title} active={!lightboxOpen}/>}

                {galleryMedia.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={showPreviousImage}
                      className="absolute left-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/35 bg-black/35 text-white backdrop-blur-sm transition-all duration-150 hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      aria-label={tx("Previous image")}
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      onClick={showNextImage}
                      className="absolute right-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/35 bg-black/35 text-white backdrop-blur-sm transition-all duration-150 hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      aria-label={tx("Next image")}
                    >
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  </>
                )}

                <div className={`pointer-events-none absolute inset-x-0 flex items-end justify-between px-4 ${selectedMedia?.kind === "video" ? "top-3" : "bottom-0 bg-gradient-to-t from-black/55 via-black/10 to-transparent pb-4 pt-10"}`}>
                  <span className="rounded-full border border-white/20 bg-black/35 px-3 py-1 text-xs font-medium text-white backdrop-blur-sm">
                    {selectedImageIndex + 1} / {galleryMedia.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-white/20 bg-black/35 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm transition-all duration-150 hover:bg-black/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                    aria-label={tx("View larger")}
                  >
                    <Expand className="h-3.5 w-3.5" />{tx("View larger")}</button>
                </div>
              </div>

              {galleryMedia.length > 1 && (
                <div className="grid grid-cols-4 gap-3 sm:grid-cols-5">
                  {galleryMedia.map((media, index) => {
                    const isActive = index === selectedImageIndex;

                    return (
                      <button
                        key={`${product.id}-image-${index}`}
                        type="button"
                        onClick={() => setSelectedImageIndex(index)}
                        className={`relative overflow-hidden rounded-md border bg-secondary transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                          isActive
                            ? "border-primary shadow-[0_10px_24px_-16px_rgba(27,58,92,0.65)]"
                            : "border-border hover:border-primary/50"
                        }`}
                        aria-label={media.kind === "video" ? videoLabel : tx("Show image {n}", {n: index + 1})}
                      >
                        <img
                          src={media.kind === "video" ? media.poster : media.src}
                          alt=""
                          aria-hidden="true"
                          className="aspect-square h-full w-full object-cover"
                          loading="lazy"
                        />
                        {media.kind === "video" && <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20"><Play aria-hidden="true" className="h-8 w-8 rounded-full bg-black/60 p-1.5 text-white"/></span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Content */}
            <div className="space-y-6">
              <h1 className="font-serif text-3xl font-bold text-foreground md:text-4xl">
                {product.title}
              </h1>

              <div className="rounded-lg border border-border bg-card p-5 space-y-3">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                  {product.listingType === "fixed-price" ? tx("Fixed price") : t("detail.auctionDetails")}
                </h2>
                {product.listingType === "fixed-price" ? <FixedPriceMetadata product={product} /> : <AuctionMetadata product={product} />}
                <p className="text-xs leading-relaxed text-muted-foreground">{product.listingType === "fixed-price" ? tx("Purchases are completed on Tradera. Shipping and any additional fees are shown on the listing.") : t("detail.handoff")}</p>
                <a
                  href={product.traderaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cta-press inline-flex h-12 items-center gap-2 rounded-md bg-primary px-8 text-sm font-medium text-primary-foreground transition-colors duration-150 hover:bg-navy-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  {product.listingType === "fixed-price" ? tx("Buy on Tradera") : t("detail.viewOnTradera")}
                  <ExternalLink className="h-4 w-4" />
                </a>
              </div>

              <section className="watch-specification-panel" aria-labelledby="watch-specification-title">
                <div className="watch-specification-header">
                  <span className="watch-specification-seal" aria-hidden="true"><BadgeCheck size={23} strokeWidth={1}/></span>
                  <div>
                    <p className="text-[10px] uppercase tracking-[.22em] text-primary">{t("detail.listingInfoEyebrow")}</p>
                    <h2 id="watch-specification-title" className="mt-2 font-serif text-2xl text-foreground">{t("detail.specificationsTitle")}</h2>
                  </div>
                </div>
                <dl className="watch-specification-grid">
                  {specifications.map(spec => <div key={spec.key} className="watch-specification-field">
                    <dt>{spec.labels[labelIndex]}</dt>
                    <dd>{content(spec.value)}</dd>
                  </div>)}
                  <div className="watch-specification-field"><dt>{t("detail.specItem")}</dt><dd>{getItemNumber(product)}</dd></div>
                </dl>
              </section>

            </div>
          </article>
        )}
      </main>
      <Footer />

      <Dialog open={lightboxOpen} onOpenChange={setLightboxOpen}>
        <DialogContent className="max-w-5xl border-border/70 bg-card p-3 sm:p-4">
          <DialogTitle className="sr-only">
            {product ? `${product.title} image gallery` : tx("Image gallery")}
          </DialogTitle>

          {product && (
            <div className="space-y-4">
              <div className="relative overflow-hidden rounded-lg bg-secondary">
                {selectedMedia && <ListingMediaViewer media={selectedMedia} title={product.title} active={lightboxOpen}/>}

                {galleryMedia.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={showPreviousImage}
                      className="absolute left-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-black/40 text-white backdrop-blur-sm transition-all duration-150 hover:bg-black/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      aria-label={tx("Previous image")}
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      onClick={showNextImage}
                      className="absolute right-3 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-black/40 text-white backdrop-blur-sm transition-all duration-150 hover:bg-black/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                      aria-label={tx("Next image")}
                    >
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  </>
                )}
              </div>

              {galleryMedia.length > 1 && (
                <div className="flex gap-3 overflow-x-auto pb-1">
                  {galleryMedia.map((media, index) => {
                    const isActive = index === selectedImageIndex;

                    return (
                      <button
                        key={`${product.id}-lightbox-image-${index}`}
                        type="button"
                        onClick={() => setSelectedImageIndex(index)}
                        className={`relative shrink-0 overflow-hidden rounded-md border bg-secondary transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                          isActive ? "border-primary" : "border-border hover:border-primary/50"
                        }`}
                        aria-label={media.kind === "video" ? videoLabel : tx("Show image {n}", {n: index + 1})}
                      >
                        <img
                          src={media.kind === "video" ? media.poster : media.src}
                          alt=""
                          aria-hidden="true"
                          className="h-20 w-20 object-cover"
                          loading="lazy"
                        />
                        {media.kind === "video" && <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20"><Play aria-hidden="true" className="h-8 w-8 rounded-full bg-black/60 p-1.5 text-white"/></span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default ProductDetail;
