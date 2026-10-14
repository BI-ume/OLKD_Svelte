from munimap.extensions import db

__all__ = ['ProtectedProject']


project_group = db.Table(
    'mm_project_group', db.metadata,
    db.Column('mm_project_id', db.Integer, db.ForeignKey('mm_projects.id')),
    db.Column('mb_group_id', db.Integer, db.ForeignKey('mb_group.mb_group_id'))
)


class ProtectedProject(db.Model):
    __tablename__ = 'mm_projects'

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String, nullable=False, unique=True)

    groups = db.relationship(
        'MBGroup',
        secondary=project_group,
        backref='projects'
    )

    @classmethod
    def by_id(cls, id):
        return db.session.get(cls, id)

    @classmethod
    def by_name(cls, name):
        return cls.query.filter(cls.name == name).first()

    def to_dict(self, project_names):
        return dict(
            id=self.id,
            name=self.name,
            missingConfig=self.name not in project_names
        )
