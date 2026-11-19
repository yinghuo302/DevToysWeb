import { notFound } from 'next/navigation'
import { ToolDashboard } from '@/components/tool-dashboard'
import { JsonLd } from '@/features/seo/components/json-ld'
import { homeMetadata } from '@/features/seo/domain/metadata'
import { toolListJsonLd, websiteJsonLd } from '@/features/seo/domain/structured-data'
import { isLocale, locales } from '@/i18n/dictionaries'

// Next.js 16 `output: export` requires every dynamic segment to enumerate its
// params. The parent layout provides `locale`, but the page must declare it too
// to avoid "missing param /[locale] in generateStaticParams()" in next dev.
export const generateStaticParams = () => locales.map((locale) => ({ locale }))

export const generateMetadata = async ({ params }: { params: Promise<{ locale: string }> }) => {
  const { locale } = await params
  if (!isLocale(locale)) notFound()
  return homeMetadata(locale)
}

const Page = async ({ params }: { params: Promise<{ locale: string }> }) => {
  const { locale } = await params
  if (!isLocale(locale)) notFound()

  return (
    <>
      <JsonLd data={[websiteJsonLd(locale), toolListJsonLd(locale)]} />
      <ToolDashboard />
    </>
  )
}

export default Page
