class ApiError(Exception):
    """Erreur renvoyée au client : statut HTTP et message en français."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
