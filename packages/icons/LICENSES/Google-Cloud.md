# Google Cloud icons

Source: https://cloud.google.com/icons — "Core product icons" (`core-products-icons.zip`) and "Product category
icons" (`category-icons.zip`), the icon system Google introduced in 2025 (zips dated 2025-08-21), with the product →
category assignments of the "Google Cloud product icons" guide
(https://services.google.com/fh/files/misc/google-cloud-product-icons.pdf, updated May 2026).

Google describes them as "Official Google Cloud icons to build your own architectural diagrams or reference
architectures". The page and the downloads carry no separate license or redistribution terms; Google's brand and
trademark rules apply (https://about.google/brand-resource-center/). The `diagrammar` npm
package does not include them: the CLI downloads the two zips from Google's own addresses the first time a diagram
uses a `gcp:` icon (or on `diagrammar icons install`), checks their SHA-256 and converts them on the user's machine
(SVG optimization only, no visual change), for drawing architecture diagrams. The guide says the older
"legacy console" icons should not be used as of 2026, so they are not included.

Google Cloud and the product names and icons are trademarks of Google LLC.
