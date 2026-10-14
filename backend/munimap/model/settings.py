from sqlalchemy import and_

from munimap.extensions import db

__all__ = ['ProjectSettings', 'ProjectDefaultSettings']


project_settings_user = db.Table(
    'mm_project_settings_user', db.metadata,
    db.Column('mm_project_settings_id', db.Integer, db.ForeignKey('mm_project_settings.id')),
    db.Column('mb_user_id', db.Integer, db.ForeignKey('mb_user.mb_user_id'))
)


class ProjectDefaultSettings(db.Model):
    __tablename__ = 'mm_project_default_settings'

    id = db.Column(db.Integer, primary_key=True)

    # Plain ids without foreign keys, as in the existing schema
    mm_project_id = db.Column(db.Integer, nullable=False)
    mm_project_settings_id = db.Column(db.Integer, nullable=False)
    mb_user_id = db.Column(db.Integer)

    def __init__(self, project, project_settings, user):
        self.mm_project_id = project.id
        self.mm_project_settings_id = project_settings.id
        self.mb_user_id = user.id

    @classmethod
    def by_project_and_user(cls, project, user):
        q = cls.query.filter(
            and_(cls.mm_project_id == project.id,
                 cls.mb_user_id == user.id)
        )
        return q.first()

    @classmethod
    def by_user(cls, user):
        return cls.query.filter(cls.mb_user_id == user.id).all()


class ProjectSettings(db.Model):
    __tablename__ = 'mm_project_settings'

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String, nullable=False)
    project = db.Column(db.String, nullable=False)
    settings = db.Column(db.String)

    user = db.relationship(
        'MBUser',
        secondary=project_settings_user,
        backref='project_settings'
    )

    def __init__(self, name, project, settings):
        self.name = name
        self.project = project
        self.settings = settings

    @classmethod
    def by_id(cls, id):
        return db.session.get(cls, id)

    @classmethod
    def by_user_and_project(cls, user, project):
        q = cls.query.filter(cls.project == project, cls.user.contains(user))
        return q.all()

    def __str__(self):
        return self.name
