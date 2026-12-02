# AWS Architecture Icons

Source: https://aws.amazon.com/architecture/icons/ — asset package `Icon-package_07312026` (Q3 2026 release, July 31, 2026).

AWS's terms, as published on that page:

> To help you build diagrams, this page has Amazon Web Services (AWS) product icons, resources, and tools you can
> use. We allow customers and partners to use these toolkits and assets to create architecture diagrams.
>
> AWS architecture icons are designed to be simple, so you can easily use them in diagrams. You can also put icons
> in materials like whitepapers, presentations, data sheets, and posters.
>
> You can build diagrams with preexisting libraries on third-party tools. Check that you're using up-to-date icons,
> because some libraries may contain legacy icon sets.

The package itself carries no license file, and AWS publishes no redistribution license: the icons are made
available for creating architecture diagrams. So the `diagrammar` npm package does not include them. The first time
a diagram uses an `aws:` icon (or on `diagrammar icons install`), the CLI downloads the asset package above from
AWS's own address, checks its SHA-256, and converts it on the user's machine (SVG optimization only, no visual
change); the user then uses the icons under these terms, for drawing architecture diagrams. AWS, the AWS logo and the service
names and icons are trademarks of Amazon.com, Inc. or its affiliates; use them per the AWS Trademark Guidelines
(https://aws.amazon.com/trademark-guidelines/) and the AWS Site Terms (https://aws.amazon.com/terms/).
