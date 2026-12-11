import datetime
import hashlib
import uuid

from flask import current_app
from flask_login import UserMixin
from sqlalchemy import func

from munimap.extensions import db

__all__ = ['MBUser', 'EmailVerification', 'hash_password', 'password_error',
           'MAX_USERNAME_LENGTH']

MIN_PASSWORD_LENGTH = 6
# mb_user.mb_user_name is varchar(50)
MAX_USERNAME_LENGTH = 50

mb_user_mb_group = db.Table(
    'mb_user_mb_group', db.metadata,
    db.Column('fkey_mb_user_id', db.Integer, db.ForeignKey('mb_user.mb_user_id', ondelete='CASCADE'), nullable=False),
    db.Column('fkey_mb_group_id', db.Integer, db.ForeignKey('mb_group.mb_group_id', ondelete='CASCADE'), nullable=False)
)

RECOVER_VALID_FOR = datetime.timedelta(days=1)


def hash_password(password):
    """The single place that decides how passwords are stored.

    MD5 as long as the AngularJS app checks passwords against the same column.
    """
    return hashlib.md5(password.encode('utf-8')).hexdigest()


def password_error(password):
    """German error message if the password is not acceptable, else None."""
    if not password or len(password) < MIN_PASSWORD_LENGTH:
        return f'Das Passwort muss mindestens {MIN_PASSWORD_LENGTH} Zeichen lang sein'
    return None


class MBUser(db.Model, UserMixin):
    __tablename__ = 'mb_user'

    mb_user_id = db.Column(db.Integer(), primary_key=True)
    mb_user_name = db.Column(db.String(), nullable=False)
    mb_user_password = db.Column(db.String(), nullable=False)
    mb_user_active = db.Column(db.Boolean, default=True)
    mb_user_idm_managed = db.Column(db.Boolean, default=True)
    mb_user_owner = db.Column(db.Integer(), nullable=False, default=0)
    mb_user_description = db.Column(db.String())
    mb_user_login_count = db.Column(db.Integer(), nullable=False, default=0)
    mb_user_email = db.Column(db.String())
    mb_user_phone = db.Column(db.String())
    mb_user_department = db.Column(db.String())
    mb_user_organisation_name = db.Column(db.String())
    mb_user_position_name = db.Column(db.String())
    mb_user_facsimile = db.Column(db.String())
    mb_user_delivery_point = db.Column(db.String())
    mb_user_city = db.Column(db.String())
    mb_user_postal_code = db.Column(db.Integer())
    mb_user_country = db.Column(db.String())
    mb_user_street = db.Column(db.String())
    mb_user_housenumber = db.Column(db.String())
    mb_user_valid_from = db.Column(db.Date())
    mb_user_valid_to = db.Column(db.Date())
    mb_user_firstname = db.Column(db.String(), default='')
    mb_user_lastname = db.Column(db.String(), default='')
    mb_user_academictitle = db.Column(db.String(), default='')
    mb_user_dienstkey = db.Column(db.String())

    groups = db.relationship(
        'MBGroup',
        secondary=mb_user_mb_group,
        backref='users'
    )

    email_verification = db.relationship(
        'EmailVerification',
        backref='user',
        cascade='all, delete'
    )

    @property
    def is_disabled(self):
        if not self.mb_user_active:
            return True
        if self.mb_user_valid_to is not None and datetime.date.today() > self.mb_user_valid_to:
            return True
        return False

    @property
    def id(self):
        return self.mb_user_id

    @property
    def name(self):
        return self.mb_user_name

    @property
    def email(self):
        return self.mb_user_email

    @property
    def groups_list(self):
        return [group.name for group in self.groups]

    @property
    def is_admin(self):
        return current_app.config['ADMIN_GROUP'] in self.groups_list

    @property
    def alkis_rights(self):
        """ALKIS rights by group, as in the AngularJS app; admins get no extra rights.

        owner: owner data; official: owner data and the official products;
        legitimation: has to state a legitimate interest with every lookup.
        """
        groups = set(self.groups_list)
        config = current_app.config
        official = config['ALKIS_WITH_OWNER_OFFICIAL'] in groups
        return {
            'owner': official or config['ALKIS_WITH_OWNER_GROUP'] in groups,
            'official': official,
            'legitimation': config['ALKIS_LEGITIMATION_GROUP'] in groups,
        }

    @property
    def valid_to(self):
        if self.mb_user_valid_to:
            return self.mb_user_valid_to.strftime("%d.%m.%Y")
        return None

    @property
    def valid_from(self):
        if self.mb_user_valid_from:
            return self.mb_user_valid_from.strftime("%d.%m.%Y")
        return None

    @property
    def projects(self):
        projects = []
        for group in self.groups:
            for project in group.projects:
                if project not in projects:
                    projects.append(project)
        return projects

    @classmethod
    def by_id(cls, id):
        return db.session.get(cls, id)

    @classmethod
    def by_email(cls, email):
        q = cls.query.filter(func.lower(cls.mb_user_email) == func.lower(email))
        return q.first()

    @classmethod
    def by_name(cls, username):
        q = cls.query.filter(func.lower(cls.mb_user_name) == func.lower(username))
        return q.first()

    def update_password(self, password):
        if not password:
            raise ValueError("Password must be non empty.")
        self.mb_user_password = hash_password(password)

    def check_password(self, password):
        if not self.mb_user_password:
            return False
        return hash_password(password) == self.mb_user_password

    def to_dict(self):
        return dict(
            id=self.id,
            name=self.name,
            status=self.mb_user_active,
            department=self.mb_user_department,
            valid_to=self.valid_to,
            email=self.email,
            groups=[{'id': g.id, 'name': g.name} for g in self.groups]
        )

    def to_mb_dict(self):
        return dict(
            mb_user_id=self.mb_user_id,
            mb_user_name=self.mb_user_name,
            mb_user_active=self.mb_user_active,
            mb_user_description=self.mb_user_description,
            mb_user_login_count=self.mb_user_login_count,
            mb_user_email=self.mb_user_email,
            mb_user_phone=self.mb_user_phone,
            mb_user_department=self.mb_user_department,
            mb_user_organisation_name=self.mb_user_organisation_name,
            mb_user_position_name=self.mb_user_position_name,
            mb_user_facsimile=self.mb_user_facsimile,
            mb_user_delivery_point=self.mb_user_delivery_point,
            mb_user_city=self.mb_user_city,
            mb_user_postal_code=self.mb_user_postal_code,
            mb_user_country=self.mb_user_country,
            mb_user_street=self.mb_user_street,
            mb_user_housenumber=self.mb_user_housenumber,
            mb_user_valid_to=self.valid_to,
            mb_user_valid_from=self.valid_from,
            mb_user_firstname=self.mb_user_firstname,
            mb_user_lastname=self.mb_user_lastname,
            mb_user_academictitle=self.mb_user_academictitle,
            mb_user_dienstkey=self.mb_user_dienstkey,
            groups=[{'id': g.id, 'name': g.name} for g in self.groups]
        )


    def to_session_dict(self):
        """What the frontend learns about the logged-in user."""
        return dict(
            id=self.id,
            name=self.name,
            firstname=self.mb_user_firstname,
            lastname=self.mb_user_lastname,
            groups=self.groups_list,
            isAdmin=self.is_admin,
            alkis=self.alkis_rights
        )


class EmailVerification(db.Model):
    __tablename__ = 'password_recovery'

    id = db.Column(db.Integer, primary_key=True)
    hash = db.Column(db.String, unique=True, nullable=False)
    user_id = db.Column(db.Integer, db.ForeignKey('mb_user.mb_user_id'))
    valid_till = db.Column(
        db.DateTime(timezone=True),
        default=lambda: datetime.datetime.now(datetime.UTC) + RECOVER_VALID_FOR
    )

    @classmethod
    def by_hash(cls, hash):
        return cls.query.filter(cls.hash == hash).first()

    @classmethod
    def recover(cls, user):
        return cls(user_id=user.id, hash=str(uuid.uuid4()))

    @property
    def expired(self):
        valid_till = self.valid_till
        # SQLite hands timestamps back without their zone
        if valid_till.tzinfo is None:
            valid_till = valid_till.replace(tzinfo=datetime.UTC)
        return datetime.datetime.now(datetime.UTC) >= valid_till
