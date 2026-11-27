import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { ToasterComponent } from '@shared/ui/toaster.component';
import { SessionKeeperService } from '@shared/core/session-keeper.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, ToasterComponent],
  template: `<router-outlet></router-outlet><app-toaster></app-toaster>`
})
export class AppComponent {
  /** Keeps an active login from expiring (renews it in the background). */
  constructor() { inject(SessionKeeperService).start(); }
}
