"""Command-line access for when the admin interface cannot help:
the first start with an empty database, and admins locked out of it.

Run inside the backend, e.g. `docker compose exec backend flask create-admin <name>`.
Both commands act on DATABASE_URL — on the test and production servers that
is the shared user database.
"""
import datetime

import click
from flask import current_app

from munimap.extensions import db
from munimap.model import MBGroup, MBUser, MAX_USERNAME_LENGTH, password_error


def _prompt_password():
    while True:
        password = click.prompt('Passwort', hide_input=True, confirmation_prompt='Passwort wiederholen')
        error = password_error(password)
        if error is None:
            return password
        click.echo(error, err=True)


def _admin_group():
    """The first group of ADMIN_GROUPS, created if it does not exist yet."""
    name = current_app.config['ADMIN_GROUPS'][0]
    group = MBGroup.by_name(name)
    if group is None:
        group = MBGroup()
        group.name = name
        group.title = name
        db.session.add(group)
        click.echo(f'Gruppe "{name}" angelegt.')
    return group


def register_cli(app):

    @app.cli.command('create-admin')
    @click.argument('name')
    def create_admin(name):
        """Create user NAME (asks for a password) and add them to the admin group.

        An existing user is only added to the admin group; their password stays.
        """
        if len(name) > MAX_USERNAME_LENGTH:
            raise click.ClickException(f'Der Benutzername darf höchstens {MAX_USERNAME_LENGTH} Zeichen lang sein.')

        user = MBUser.by_name(name)
        if user is None:
            user = MBUser(mb_user_name=name, mb_user_valid_from=datetime.date.today())
            user.update_password(_prompt_password())
            db.session.add(user)
            click.echo(f'Benutzer "{name}" angelegt.')
        else:
            click.echo(f'Benutzer "{user.name}" existiert bereits; das Passwort bleibt unverändert.')

        group = _admin_group()
        if group in user.groups:
            click.echo(f'"{user.name}" ist bereits in der Gruppe "{group.name}".')
        else:
            user.groups.append(group)
            click.echo(f'"{user.name}" zur Gruppe "{group.name}" hinzugefügt.')
        db.session.commit()

    @app.cli.command('set-password')
    @click.argument('name')
    def set_password(name):
        """Set a new password for user NAME and reset their failed logins.

        Does not change whether the account is active or when it expires.
        """
        user = MBUser.by_name(name)
        if user is None:
            raise click.ClickException(f'Benutzer "{name}" nicht gefunden.')

        user.update_password(_prompt_password())
        user.mb_user_login_count = 0
        db.session.commit()
        click.echo(f'Passwort für "{user.name}" gesetzt, Fehlversuche zurückgesetzt.')
        if user.is_disabled:
            click.echo('Hinweis: das Konto ist inaktiv oder abgelaufen und kann sich so nicht anmelden.', err=True)
