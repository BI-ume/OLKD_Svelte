from munimap.extensions import db

__all__ = ['ProtectedLayer']


layer_group = db.Table(
    'mm_layer_group', db.metadata,
    db.Column('mm_layer_id', db.Integer, db.ForeignKey('mm_layers.id')),
    db.Column('mb_group_id', db.Integer, db.ForeignKey('mb_group.mb_group_id'))
)


class ProtectedLayer(db.Model):
    __tablename__ = 'mm_layers'

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String, nullable=False, unique=True)
    title = db.Column(db.String, nullable=False)

    groups = db.relationship(
        'MBGroup',
        secondary=layer_group,
        backref='layers'
    )

    @classmethod
    def by_id(cls, id):
        return db.session.get(cls, id)

    @classmethod
    def by_name(cls, name):
        return cls.query.filter(cls.name == name).first()

    @classmethod
    def layer_names(cls):
        return [l.name for l in cls.query.all()]

    def has_user_permission(self, user):
        return any(group in self.groups for group in user.groups)

    def to_dict(self, layer_config_names):
        return dict(
            id=self.id,
            name=self.name,
            title=self.title,
            missingConfig=self.name not in layer_config_names
        )
