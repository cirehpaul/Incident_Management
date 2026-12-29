CORE on IIS
===========

CORE home
    https://sdstestwebapp.equicom.com/core

Admin sign-in
    https://sdstestwebapp.equicom.com/core/sign-in

Public dashboard
    https://sdstestwebapp.equicom.com/core/public-dashboard

1. Extract into a new folder. Keep the previous release for rollback.
   Use Node.js 20 or later. Dependencies are included. Keep only iis\site
   web-accessible. Use the test service environment or a protected .env.local
   next to server.js. See .env.example and README.txt in the release root.

2. Start the standalone app with START.bat or node server.js. CORE listens
   on 127.0.0.1:3308 by default. Check the locally served sign-in page at
   http://127.0.0.1:3308/core. Browser sessions use HTTPS through IIS.
   Verify the approved test DB host and COREDB_PORT=3307 in the service
   environment. Run node database/check.cjs --runtime before routing traffic.

3. Use the existing IIS site and certificate for sdstestwebapp.equicom.com.
   IIS needs Static Content, URL Rewrite, and Application Request Routing
   (ARR). From an Administrator terminal in the extracted folder, run
   this command.

       npm run iis:configure

   The configuration command creates an IIS backup before saving changes.

   For a site whose HTTPS binding has no hostname, specify the IIS site
   name with npm run iis:configure -- -SiteName "Default Web Site".

   If your server administrator is configuring IIS manually, add an
   application with alias core to the existing HTTPS site and set its
   physical path to this ZIP's iis\site folder. It contains the default
   index.html and web.config. Enable ARR proxying and preserveHostHeader,
   which are shared IIS server settings. The IIS identity needs read access
   to iis\site.

   If the Node port changes, set PORT in .env.local and update both rewrite
   targets in iis\site\web.config. The /core prefix must stay on both
   targets. Use the public HTTPS URLs for normal use.

4. For connection errors, run npm run iis:diagnose on ANATALOY from the
   active release folder. Use the same environment as the Node service.
   This compares the direct Next.js listener, public IIS routes, and
   MariaDB. A failed check produces a nonzero exit status. Open the log
   in logs\. To select the IIS site explicitly, run:

       npm run iis:diagnose -- https://sdstestwebapp.equicom.com/core "Default Web Site"

The archive does not contain production credentials or certificates.
