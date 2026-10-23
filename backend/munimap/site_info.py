"""Contact details and footer links shared by every app and page.

The single source for the admin and project pages (Jinja: `site`) and the map
app (config endpoint: `site`). Not part of the app configs: they are the same
for every app.
"""

SITE_INFO = {
    'copyright': 'Stadt Bielefeld, Amt für Geoinformation und Kataster',
    # Both pages are still served by the AngularJS app (/pages/<name>)
    'imprintUrl': 'https://stadtplan.bielefeld.de/pages/about',
    'termsUrl': 'https://stadtplan.bielefeld.de/pages/nutzungsbedingungen',
    'contact': {
        'email': 'olkd@bielefeld.de',
        'emailSubject': 'onlineKARTENdienst Stadt Bielefeld',
        'phones': [
            {'label': '0521/51-3140', 'tel': '+49521513140'},
            {'label': '-3179', 'tel': '+49521513179'},
        ],
        'publicServicesUrl': 'https://www.bielefeld01.de/geo/portal/geoportal.php',
    },
}
