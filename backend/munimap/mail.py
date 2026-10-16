import logging
import smtplib
from email.message import EmailMessage

from flask import current_app

log = logging.getLogger('munimap.mail')


def send_mail(to, subject, body):
    """Send a plain-text mail.

    Reads the same MAIL_* settings as flask-mailman in the AngularJS app, so the
    existing non-public config carries over. Without MAIL_SERVER, or with
    MAIL_DEBUG, the mail is only logged.
    """
    config = current_app.config
    sender = config.get('MAIL_DEFAULT_SENDER')

    if config.get('MAIL_DEBUG') or not config.get('MAIL_SERVER'):
        log.info(f'Mail not sent (MAIL_DEBUG or no MAIL_SERVER)\nTo: {to}\nSubject: {subject}\n\n{body}')
        return

    msg = EmailMessage()
    msg['From'] = sender
    msg['To'] = to
    msg['Subject'] = subject
    msg.set_content(body)

    smtp_class = smtplib.SMTP_SSL if config.get('MAIL_USE_SSL') else smtplib.SMTP
    with smtp_class(config['MAIL_SERVER'], config.get('MAIL_PORT', 25), timeout=30) as smtp:
        if config.get('MAIL_USE_TLS'):
            smtp.starttls()
        if config.get('MAIL_USERNAME'):
            smtp.login(config['MAIL_USERNAME'], config.get('MAIL_PASSWORD', ''))
        smtp.send_message(msg)
