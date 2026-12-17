// On touch screens the projects menu opens on tap instead of hover
if (!window.matchMedia('(hover: hover)').matches) {
    const dropdown = document.querySelector('.dropdown');

    document.querySelector('.dropdown-toggle').addEventListener('click', (e) => {
        e.stopPropagation();
        dropdown.classList.toggle('open');
    });

    document.addEventListener('click', () => {
        dropdown.classList.remove('open');
    });
}
